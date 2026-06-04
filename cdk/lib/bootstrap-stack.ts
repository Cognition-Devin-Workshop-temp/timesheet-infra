import * as cdk from 'aws-cdk-lib/core';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface BootstrapStackProps extends cdk.StackProps {
  awsRegion?: string;
  allowDestroy?: boolean;
  githubOrg?: string;
  githubRepo?: string;
}

export class BootstrapStack extends cdk.Stack {
  public readonly ecrRepositoryArn: string;
  public readonly ecrRepositoryUrl: string;
  public readonly terraformStateBucketName: string;
  public readonly terraformLockTableName: string;
  public readonly githubActionsRoleArn: string;

  constructor(scope: Construct, id: string, props?: BootstrapStackProps) {
    super(scope, id, props);

    const awsRegion = props?.awsRegion ?? 'us-east-1';
    const allowDestroy = props?.allowDestroy ?? true;
    const githubOrg = props?.githubOrg ?? 'Cognition-Partner-Workshops';
    const githubRepo = props?.githubRepo ?? 'hosting-client-timesheet-app';

    const tags: Record<string, string> = {
      Environment: 'shared',
      Project: 'client-timesheet-app',
      ManagedBy: 'cdk-bootstrap',
    };

    // =========================================================================
    // Terraform State Backend Resources
    // =========================================================================

    const terraformStateBucket = new s3.Bucket(this, 'TerraformStateBucket', {
      bucketName: `client-timesheet-terraform-state-${cdk.Aws.ACCOUNT_ID}`,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: allowDestroy ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
      autoDeleteObjects: allowDestroy,
    });
    cdk.Tags.of(terraformStateBucket).add('Name', 'Terraform State Bucket');

    const terraformLockTable = new dynamodb.Table(this, 'TerraformLockTable', {
      tableName: 'client-timesheet-terraform-locks',
      partitionKey: { name: 'LockID', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: allowDestroy ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
    });
    cdk.Tags.of(terraformLockTable).add('Name', 'Terraform Lock Table');

    // =========================================================================
    // ECR Repository
    // =========================================================================

    const ecrRepository = new ecr.Repository(this, 'AppEcrRepository', {
      repositoryName: 'client-timesheet-app',
      imageScanOnPush: true,
      imageTagMutability: ecr.TagMutability.MUTABLE,
      removalPolicy: allowDestroy ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
      emptyOnDelete: allowDestroy,
      lifecycleRules: [
        {
          description: 'Keep last 10 images',
          maxImageCount: 10,
        },
      ],
    });
    cdk.Tags.of(ecrRepository).add('Name', 'Client Timesheet App ECR');

    // =========================================================================
    // GitHub Actions OIDC Provider
    // =========================================================================

    const githubOidcProvider = new iam.OpenIdConnectProvider(this, 'GitHubActionsOidcProvider', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
      thumbprints: ['6938fd4d98bab03faadb97b34396831e3780aea1'],
    });
    cdk.Tags.of(githubOidcProvider).add('Name', 'GitHub Actions OIDC Provider');

    // =========================================================================
    // IAM Role for GitHub Actions CD Pipeline (Least Privilege)
    // =========================================================================

    const githubActionsRole = new iam.Role(this, 'GitHubActionsDeployRole', {
      roleName: 'client-timesheet-github-actions-deploy',
      assumedBy: new iam.FederatedPrincipal(
        githubOidcProvider.openIdConnectProviderArn,
        {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          },
          StringLike: {
            'token.actions.githubusercontent.com:sub': `repo:${githubOrg}/${githubRepo}:*`,
          },
        },
        'sts:AssumeRoleWithWebIdentity',
      ),
    });
    cdk.Tags.of(githubActionsRole).add('Name', 'GitHub Actions Deploy Role');

    // ECR Push/Pull Policy
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'ECRGetAuthToken',
      actions: ['ecr:GetAuthorizationToken'],
      resources: ['*'],
    }));
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'ECRPushPull',
      actions: [
        'ecr:BatchCheckLayerAvailability',
        'ecr:GetDownloadUrlForLayer',
        'ecr:BatchGetImage',
        'ecr:PutImage',
        'ecr:InitiateLayerUpload',
        'ecr:UploadLayerPart',
        'ecr:CompleteLayerUpload',
      ],
      resources: [ecrRepository.repositoryArn],
    }));

    // EC2 Describe Policy
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'EC2DescribeAll',
      actions: ['ec2:DescribeInstances'],
      resources: ['*'],
    }));

    // SSM Send Command Policy
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'SSMSendCommand',
      actions: ['ssm:SendCommand'],
      resources: [
        `arn:aws:ssm:${awsRegion}::document/AWS-RunShellScript`,
        `arn:aws:ec2:${awsRegion}:${cdk.Aws.ACCOUNT_ID}:instance/*`,
      ],
      conditions: {
        StringEquals: {
          'ssm:resourceTag/Project': 'client-timesheet-app',
        },
      },
    }));
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'SSMGetCommandInvocation',
      actions: ['ssm:GetCommandInvocation'],
      resources: ['*'],
    }));

    // Lambda deployment permissions
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'LambdaUpdateCode',
      actions: [
        'lambda:UpdateFunctionCode',
        'lambda:GetFunction',
        'lambda:GetFunctionConfiguration',
      ],
      resources: [`arn:aws:lambda:${awsRegion}:${cdk.Aws.ACCOUNT_ID}:function:client-timesheet-app-*`],
    }));

    // S3 frontend deployment permissions
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'S3FrontendDeploy',
      actions: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject', 's3:ListBucket'],
      resources: [
        `arn:aws:s3:::client-timesheet-app-frontend-${cdk.Aws.ACCOUNT_ID}`,
        `arn:aws:s3:::client-timesheet-app-frontend-${cdk.Aws.ACCOUNT_ID}/*`,
      ],
    }));

    // Terraform state access
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'TerraformStateAccess',
      actions: ['s3:GetObject', 's3:PutObject', 's3:ListBucket'],
      resources: [
        terraformStateBucket.bucketArn,
        `${terraformStateBucket.bucketArn}/*`,
      ],
    }));
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'DynamoDBStateLock',
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem'],
      resources: [terraformLockTable.tableArn],
    }));

    // ECS/SonarQube permissions
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'ECSClusterAccess',
      actions: [
        'ecs:DescribeServices',
        'ecs:DescribeTasks',
        'ecs:ListTasks',
        'ecs:UpdateService',
      ],
      resources: [
        `arn:aws:ecs:${awsRegion}:${cdk.Aws.ACCOUNT_ID}:cluster/client-timesheet-app-sonarqube`,
        `arn:aws:ecs:${awsRegion}:${cdk.Aws.ACCOUNT_ID}:service/client-timesheet-app-sonarqube/*`,
        `arn:aws:ecs:${awsRegion}:${cdk.Aws.ACCOUNT_ID}:task/client-timesheet-app-sonarqube/*`,
      ],
    }));
    githubActionsRole.addToPolicy(new iam.PolicyStatement({
      sid: 'EC2DescribeNetworkInterfaces',
      actions: ['ec2:DescribeNetworkInterfaces'],
      resources: ['*'],
    }));

    // =========================================================================
    // Outputs
    // =========================================================================

    this.ecrRepositoryArn = ecrRepository.repositoryArn;
    this.ecrRepositoryUrl = ecrRepository.repositoryUri;
    this.terraformStateBucketName = terraformStateBucket.bucketName;
    this.terraformLockTableName = terraformLockTable.tableName;
    this.githubActionsRoleArn = githubActionsRole.roleArn;

    new cdk.CfnOutput(this, 'TerraformStateBucketOutput', {
      description: 'S3 bucket for Terraform state',
      value: terraformStateBucket.bucketName,
    });
    new cdk.CfnOutput(this, 'TerraformLockTableOutput', {
      description: 'DynamoDB table for Terraform state locking',
      value: terraformLockTable.tableName,
    });
    new cdk.CfnOutput(this, 'EcrRepositoryUrlOutput', {
      description: 'ECR repository URL for the application',
      value: ecrRepository.repositoryUri,
    });
    new cdk.CfnOutput(this, 'EcrRepositoryNameOutput', {
      description: 'ECR repository name',
      value: ecrRepository.repositoryName,
    });
    new cdk.CfnOutput(this, 'AwsAccountIdOutput', {
      description: 'AWS Account ID',
      value: cdk.Aws.ACCOUNT_ID,
    });
    new cdk.CfnOutput(this, 'GitHubActionsRoleArnOutput', {
      description: 'IAM Role ARN for GitHub Actions to assume via OIDC',
      value: githubActionsRole.roleArn,
    });
    new cdk.CfnOutput(this, 'GitHubActionsOidcProviderArnOutput', {
      description: 'GitHub Actions OIDC Provider ARN',
      value: githubOidcProvider.openIdConnectProviderArn,
    });

    // Apply tags to all resources
    Object.entries(tags).forEach(([key, value]) => {
      cdk.Tags.of(this).add(key, value);
    });
  }
}
