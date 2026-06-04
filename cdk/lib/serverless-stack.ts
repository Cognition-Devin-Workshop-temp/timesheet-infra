import * as cdk from 'aws-cdk-lib/core';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigatewayv2Integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as efs from 'aws-cdk-lib/aws-efs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import * as path from 'path';

export interface ServerlessStackProps extends cdk.StackProps {
  awsRegion?: string;
  environment?: string;
  appName?: string;
  lambdaMemorySize?: number;
  lambdaTimeout?: number;
  enableSonarqube?: boolean;
  sonarqubeCpu?: number;
  sonarqubeMemory?: number;
}

export class ServerlessStack extends cdk.Stack {
  public readonly apiEndpoint: string;
  public readonly lambdaFunctionUrl: string;
  public readonly frontendUrl: string;
  public readonly frontendBucketName: string;
  public readonly lambdaFunctionName: string;

  constructor(scope: Construct, id: string, props?: ServerlessStackProps) {
    super(scope, id, props);

    const awsRegion = props?.awsRegion ?? 'us-east-1';
    const environment = props?.environment ?? 'production';
    const appName = props?.appName ?? 'client-timesheet-app';
    const lambdaMemorySize = props?.lambdaMemorySize ?? 256;
    const lambdaTimeout = props?.lambdaTimeout ?? 30;
    const enableSonarqube = props?.enableSonarqube ?? true;
    const sonarqubeCpu = props?.sonarqubeCpu ?? 512;
    const sonarqubeMemory = props?.sonarqubeMemory ?? 2048;

    const tags: Record<string, string> = {
      Environment: environment,
      Project: appName,
      ManagedBy: 'cdk',
    };

    // =========================================================================
    // DynamoDB Tables (Scale-to-Zero with On-Demand Billing)
    // =========================================================================

    const usersTable = new dynamodb.Table(this, 'UsersTable', {
      tableName: `${appName}-users`,
      partitionKey: { name: 'email', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    cdk.Tags.of(usersTable).add('Name', 'Users Table');

    const clientsTable = new dynamodb.Table(this, 'ClientsTable', {
      tableName: `${appName}-clients`,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    clientsTable.addGlobalSecondaryIndex({
      indexName: 'user_email-index',
      partitionKey: { name: 'user_email', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    cdk.Tags.of(clientsTable).add('Name', 'Clients Table');

    const workEntriesTable = new dynamodb.Table(this, 'WorkEntriesTable', {
      tableName: `${appName}-work-entries`,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    workEntriesTable.addGlobalSecondaryIndex({
      indexName: 'user_email-index',
      partitionKey: { name: 'user_email', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    workEntriesTable.addGlobalSecondaryIndex({
      indexName: 'client_id-index',
      partitionKey: { name: 'client_id', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    cdk.Tags.of(workEntriesTable).add('Name', 'Work Entries Table');

    // =========================================================================
    // S3 Bucket for Frontend (Static Website Hosting)
    // =========================================================================

    const frontendBucket = new s3.Bucket(this, 'FrontendBucket', {
      bucketName: `${appName}-frontend-${cdk.Aws.ACCOUNT_ID}`,
      websiteIndexDocument: 'index.html',
      websiteErrorDocument: 'index.html',
      publicReadAccess: true,
      blockPublicAccess: new s3.BlockPublicAccess({
        blockPublicAcls: false,
        blockPublicPolicy: false,
        ignorePublicAcls: false,
        restrictPublicBuckets: false,
      }),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    cdk.Tags.of(frontendBucket).add('Name', 'Frontend Bucket');

    // =========================================================================
    // Lambda Function for Backend API
    // =========================================================================

    const lambdaRole = new iam.Role(this, 'LambdaRole', {
      roleName: `${appName}-lambda-role`,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
    });

    // DynamoDB access policy
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: [
        'dynamodb:GetItem',
        'dynamodb:PutItem',
        'dynamodb:UpdateItem',
        'dynamodb:DeleteItem',
        'dynamodb:Query',
        'dynamodb:Scan',
      ],
      resources: [
        usersTable.tableArn,
        `${usersTable.tableArn}/index/*`,
        clientsTable.tableArn,
        `${clientsTable.tableArn}/index/*`,
        workEntriesTable.tableArn,
        `${workEntriesTable.tableArn}/index/*`,
      ],
    }));

    const lambdaFunction = new lambda.Function(this, 'ApiFunction', {
      functionName: `${appName}-api`,
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'lambda.handler',
      memorySize: lambdaMemorySize,
      timeout: cdk.Duration.seconds(lambdaTimeout),
      role: lambdaRole,
      code: lambda.Code.fromAsset(path.join(__dirname, '../../terraform/serverless/lambda-placeholder.zip')),
      environment: {
        NODE_ENV: environment,
        DB_MODE: 'dynamodb',
        USERS_TABLE: usersTable.tableName,
        CLIENTS_TABLE: clientsTable.tableName,
        WORK_ENTRIES_TABLE: workEntriesTable.tableName,
        FRONTEND_URL: frontendBucket.bucketWebsiteUrl,
      },
    });

    // Lambda Function URL
    const functionUrl = lambdaFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      cors: {
        allowedOrigins: ['*'],
        allowedMethods: [lambda.HttpMethod.ALL],
        allowedHeaders: ['*'],
        maxAge: cdk.Duration.seconds(86400),
      },
    });

    // =========================================================================
    // API Gateway (HTTP API)
    // =========================================================================

    const httpApi = new apigatewayv2.HttpApi(this, 'HttpApi', {
      apiName: `${appName}-api`,
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [
          apigatewayv2.CorsHttpMethod.GET,
          apigatewayv2.CorsHttpMethod.POST,
          apigatewayv2.CorsHttpMethod.PUT,
          apigatewayv2.CorsHttpMethod.DELETE,
          apigatewayv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['*'],
        maxAge: cdk.Duration.seconds(86400),
      },
    });

    const lambdaIntegration = new apigatewayv2Integrations.HttpLambdaIntegration(
      'LambdaIntegration',
      lambdaFunction,
    );

    httpApi.addRoutes({
      path: '/{proxy+}',
      methods: [apigatewayv2.HttpMethod.ANY],
      integration: lambdaIntegration,
    });
    httpApi.addRoutes({
      path: '/',
      methods: [apigatewayv2.HttpMethod.ANY],
      integration: lambdaIntegration,
    });

    // =========================================================================
    // SonarQube on Fargate Spot (Conditional)
    // =========================================================================

    if (enableSonarqube) {
      const vpc = ec2.Vpc.fromLookup(this, 'DefaultVpc', { isDefault: true });

      // Security Group for SonarQube
      const sonarqubeSg = new ec2.SecurityGroup(this, 'SonarqubeSecurityGroup', {
        securityGroupName: `${appName}-sonarqube-sg`,
        description: 'Security group for SonarQube',
        vpc,
        allowAllOutbound: true,
      });
      sonarqubeSg.addIngressRule(
        ec2.Peer.anyIpv4(),
        ec2.Port.tcp(9000),
        'SonarQube Web UI',
      );
      cdk.Tags.of(sonarqubeSg).add('Name', 'SonarQube Security Group');

      // EFS Security Group
      const efsSg = new ec2.SecurityGroup(this, 'EfsSecurityGroup', {
        securityGroupName: `${appName}-sonarqube-efs-sg`,
        description: 'Security group for SonarQube EFS',
        vpc,
        allowAllOutbound: true,
      });
      efsSg.addIngressRule(
        sonarqubeSg,
        ec2.Port.tcp(2049),
        'NFS from SonarQube',
      );
      cdk.Tags.of(efsSg).add('Name', 'SonarQube EFS Security Group');

      // EFS File System
      const fileSystem = new efs.FileSystem(this, 'SonarqubeEfs', {
        vpc,
        encrypted: false,
        lifecyclePolicy: efs.LifecyclePolicy.AFTER_7_DAYS,
        securityGroup: efsSg,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });
      cdk.Tags.of(fileSystem).add('Name', 'SonarQube Data');

      // ECS Cluster
      const cluster = new ecs.Cluster(this, 'SonarqubeCluster', {
        clusterName: `${appName}-sonarqube`,
        vpc,
        containerInsights: false,
        enableFargateCapacityProviders: true,
      });

      // CloudWatch Log Group
      const logGroup = new logs.LogGroup(this, 'SonarqubeLogGroup', {
        logGroupName: `/ecs/${appName}-sonarqube`,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });

      // ECS Task Definition
      const taskDefinition = new ecs.FargateTaskDefinition(this, 'SonarqubeTaskDef', {
        family: `${appName}-sonarqube`,
        cpu: sonarqubeCpu,
        memoryLimitMiB: sonarqubeMemory,
      });

      // Add EFS volume
      taskDefinition.addVolume({
        name: 'sonarqube-data',
        efsVolumeConfiguration: {
          fileSystemId: fileSystem.fileSystemId,
        },
      });

      const container = taskDefinition.addContainer('sonarqube', {
        image: ecs.ContainerImage.fromRegistry('sonarqube:lts-community'),
        essential: true,
        portMappings: [{ containerPort: 9000, hostPort: 9000, protocol: ecs.Protocol.TCP }],
        environment: {
          SONAR_ES_BOOTSTRAP_CHECKS_DISABLE: 'true',
        },
        logging: ecs.LogDrivers.awsLogs({
          logGroup,
          streamPrefix: 'sonarqube',
        }),
      });

      // ECS Service
      new ecs.FargateService(this, 'SonarqubeService', {
        serviceName: 'sonarqube',
        cluster,
        taskDefinition,
        desiredCount: 1,
        assignPublicIp: true,
        securityGroups: [sonarqubeSg],
        capacityProviderStrategies: [
          { capacityProvider: 'FARGATE_SPOT', weight: 1 },
        ],
      });

      new cdk.CfnOutput(this, 'SonarqubeClusterOutput', {
        description: 'ECS cluster name for SonarQube',
        value: cluster.clusterName,
      });
      new cdk.CfnOutput(this, 'SonarqubeInfoOutput', {
        description: 'SonarQube access information',
        value: 'SonarQube runs on Fargate Spot. Get the public IP from ECS task. Default login: admin/admin',
      });
    }

    // =========================================================================
    // Outputs
    // =========================================================================

    this.apiEndpoint = httpApi.apiEndpoint;
    this.lambdaFunctionUrl = functionUrl.url;
    this.frontendUrl = frontendBucket.bucketWebsiteUrl;
    this.frontendBucketName = frontendBucket.bucketName;
    this.lambdaFunctionName = lambdaFunction.functionName;

    new cdk.CfnOutput(this, 'ApiEndpointOutput', {
      description: 'API Gateway endpoint URL',
      value: httpApi.apiEndpoint,
    });
    new cdk.CfnOutput(this, 'LambdaFunctionUrlOutput', {
      description: 'Lambda function URL (direct access)',
      value: functionUrl.url,
    });
    new cdk.CfnOutput(this, 'FrontendUrlOutput', {
      description: 'S3 website URL for frontend',
      value: frontendBucket.bucketWebsiteUrl,
    });
    new cdk.CfnOutput(this, 'FrontendBucketOutput', {
      description: 'S3 bucket name for frontend deployment',
      value: frontendBucket.bucketName,
    });
    new cdk.CfnOutput(this, 'DynamoDbTablesOutput', {
      description: 'DynamoDB table names',
      value: JSON.stringify({
        users: usersTable.tableName,
        clients: clientsTable.tableName,
        work_entries: workEntriesTable.tableName,
      }),
    });
    new cdk.CfnOutput(this, 'LambdaFunctionNameOutput', {
      description: 'Lambda function name for deployments',
      value: lambdaFunction.functionName,
    });

    // Apply tags to all resources
    Object.entries(tags).forEach(([key, value]) => {
      cdk.Tags.of(this).add(key, value);
    });
  }
}
