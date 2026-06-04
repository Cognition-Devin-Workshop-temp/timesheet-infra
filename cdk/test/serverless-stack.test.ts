import * as cdk from 'aws-cdk-lib/core';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { ServerlessStack } from '../lib/serverless-stack';

describe('ServerlessStack', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const stack = new ServerlessStack(app, 'TestServerlessStack', {
      env: { account: '123456789012', region: 'us-east-1' },
    });
    template = Template.fromStack(stack);
  });

  describe('DynamoDB Tables', () => {
    it('should create users table with email partition key', () => {
      template.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: 'client-timesheet-app-users',
        KeySchema: [{ AttributeName: 'email', KeyType: 'HASH' }],
        BillingMode: 'PAY_PER_REQUEST',
      });
    });

    it('should create clients table with id partition key and GSI', () => {
      template.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: 'client-timesheet-app-clients',
        KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
        BillingMode: 'PAY_PER_REQUEST',
        GlobalSecondaryIndexes: Match.arrayWith([
          Match.objectLike({
            IndexName: 'user_email-index',
            KeySchema: [{ AttributeName: 'user_email', KeyType: 'HASH' }],
            Projection: { ProjectionType: 'ALL' },
          }),
        ]),
      });
    });

    it('should create work entries table with two GSIs', () => {
      template.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: 'client-timesheet-app-work-entries',
        KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
        BillingMode: 'PAY_PER_REQUEST',
        GlobalSecondaryIndexes: Match.arrayWith([
          Match.objectLike({
            IndexName: 'user_email-index',
            KeySchema: [{ AttributeName: 'user_email', KeyType: 'HASH' }],
          }),
          Match.objectLike({
            IndexName: 'client_id-index',
            KeySchema: [{ AttributeName: 'client_id', KeyType: 'HASH' }],
          }),
        ]),
      });
    });
  });

  describe('S3 Frontend Bucket', () => {
    it('should create an S3 bucket with website hosting configured', () => {
      template.hasResourceProperties('AWS::S3::Bucket', {
        WebsiteConfiguration: {
          IndexDocument: 'index.html',
          ErrorDocument: 'index.html',
        },
      });
    });

    it('should allow public access', () => {
      template.hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: false,
          BlockPublicPolicy: false,
          IgnorePublicAcls: false,
          RestrictPublicBuckets: false,
        },
      });
    });
  });

  describe('Lambda Function', () => {
    it('should create a Lambda function with Node.js 20.x runtime', () => {
      template.hasResourceProperties('AWS::Lambda::Function', {
        FunctionName: 'client-timesheet-app-api',
        Runtime: 'nodejs20.x',
        Handler: 'lambda.handler',
        MemorySize: 256,
        Timeout: 30,
      });
    });

    it('should have DynamoDB environment variables', () => {
      template.hasResourceProperties('AWS::Lambda::Function', {
        Environment: {
          Variables: Match.objectLike({
            DB_MODE: 'dynamodb',
            NODE_ENV: 'production',
          }),
        },
      });
    });

    it('should have a function URL with no auth', () => {
      template.hasResourceProperties('AWS::Lambda::Url', {
        AuthType: 'NONE',
        Cors: Match.objectLike({
          AllowOrigins: ['*'],
        }),
      });
    });
  });

  describe('API Gateway', () => {
    it('should create an HTTP API', () => {
      template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
        Name: 'client-timesheet-app-api',
        ProtocolType: 'HTTP',
        CorsConfiguration: Match.objectLike({
          AllowOrigins: ['*'],
          AllowMethods: Match.arrayWith(['GET', 'POST', 'PUT', 'DELETE']),
        }),
      });
    });

    it('should have a Lambda integration', () => {
      template.hasResourceProperties('AWS::ApiGatewayV2::Integration', {
        IntegrationType: 'AWS_PROXY',
        PayloadFormatVersion: '2.0',
      });
    });

    it('should have a default stage with auto-deploy', () => {
      template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
        StageName: '$default',
        AutoDeploy: true,
      });
    });
  });

  describe('Lambda IAM Role', () => {
    it('should create a role for Lambda with DynamoDB access', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: Match.arrayWith([
                'dynamodb:GetItem',
                'dynamodb:PutItem',
                'dynamodb:UpdateItem',
                'dynamodb:DeleteItem',
                'dynamodb:Query',
                'dynamodb:Scan',
              ]),
              Effect: 'Allow',
            }),
          ]),
        }),
      });
    });
  });

  describe('SonarQube on Fargate', () => {
    it('should create an ECS cluster', () => {
      template.hasResourceProperties('AWS::ECS::Cluster', {
        ClusterName: 'client-timesheet-app-sonarqube',
      });
    });

    it('should create a Fargate task definition', () => {
      template.hasResourceProperties('AWS::ECS::TaskDefinition', {
        Cpu: '512',
        Memory: '2048',
        NetworkMode: 'awsvpc',
        RequiresCompatibilities: ['FARGATE'],
      });
    });

    it('should have SonarQube container definition', () => {
      template.hasResourceProperties('AWS::ECS::TaskDefinition', {
        ContainerDefinitions: Match.arrayWith([
          Match.objectLike({
            Image: 'sonarqube:lts-community',
            Essential: true,
            PortMappings: Match.arrayWith([
              Match.objectLike({ ContainerPort: 9000 }),
            ]),
            Environment: Match.arrayWith([
              { Name: 'SONAR_ES_BOOTSTRAP_CHECKS_DISABLE', Value: 'true' },
            ]),
          }),
        ]),
      });
    });

    it('should create an ECS service with Fargate Spot', () => {
      template.hasResourceProperties('AWS::ECS::Service', {
        ServiceName: 'sonarqube',
        DesiredCount: 1,
        LaunchType: Match.absent(),
        CapacityProviderStrategy: Match.arrayWith([
          Match.objectLike({
            CapacityProvider: 'FARGATE_SPOT',
            Weight: 1,
          }),
        ]),
      });
    });

    it('should create a security group for SonarQube with port 9000', () => {
      template.hasResourceProperties('AWS::EC2::SecurityGroup', {
        GroupDescription: 'Security group for SonarQube',
        SecurityGroupIngress: Match.arrayWith([
          Match.objectLike({
            FromPort: 9000,
            ToPort: 9000,
            IpProtocol: 'tcp',
          }),
        ]),
      });
    });

    it('should create an EFS file system', () => {
      template.hasResourceProperties('AWS::EFS::FileSystem', {
        Encrypted: false,
        LifecyclePolicies: Match.arrayWith([
          Match.objectLike({
            TransitionToIA: 'AFTER_7_DAYS',
          }),
        ]),
      });
    });
  });

  describe('Outputs', () => {
    it('should output the API endpoint', () => {
      template.hasOutput('ApiEndpointOutput', {});
    });

    it('should output the Lambda function URL', () => {
      template.hasOutput('LambdaFunctionUrlOutput', {});
    });

    it('should output the frontend URL', () => {
      template.hasOutput('FrontendUrlOutput', {});
    });

    it('should output the Lambda function name', () => {
      template.hasOutput('LambdaFunctionNameOutput', {});
    });

    it('should output DynamoDB table names', () => {
      template.hasOutput('DynamoDbTablesOutput', {});
    });
  });
});

describe('ServerlessStack with SonarQube disabled', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const stack = new ServerlessStack(app, 'TestServerlessNoSonar', {
      env: { account: '123456789012', region: 'us-east-1' },
      enableSonarqube: false,
    });
    template = Template.fromStack(stack);
  });

  it('should NOT create an ECS cluster when SonarQube is disabled', () => {
    template.resourceCountIs('AWS::ECS::Cluster', 0);
  });

  it('should NOT create ECS service when SonarQube is disabled', () => {
    template.resourceCountIs('AWS::ECS::Service', 0);
  });

  it('should still create DynamoDB tables', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', 3);
  });

  it('should still create Lambda function', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'client-timesheet-app-api',
    });
  });
});
