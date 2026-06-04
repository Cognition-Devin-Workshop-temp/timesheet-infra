import * as cdk from 'aws-cdk-lib/core';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { BootstrapStack } from '../lib/bootstrap-stack';

describe('BootstrapStack', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const stack = new BootstrapStack(app, 'TestBootstrapStack', {
      env: { account: '123456789012', region: 'us-east-1' },
    });
    template = Template.fromStack(stack);
  });

  describe('S3 Terraform State Bucket', () => {
    it('should create an S3 bucket with versioning enabled', () => {
      template.hasResourceProperties('AWS::S3::Bucket', {
        VersioningConfiguration: { Status: 'Enabled' },
      });
    });

    it('should block all public access on state bucket', () => {
      template.hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: {
          BlockPublicAcls: true,
          BlockPublicPolicy: true,
          IgnorePublicAcls: true,
          RestrictPublicBuckets: true,
        },
      });
    });
  });

  describe('DynamoDB Lock Table', () => {
    it('should create a DynamoDB table with LockID partition key', () => {
      template.hasResourceProperties('AWS::DynamoDB::Table', {
        TableName: 'client-timesheet-terraform-locks',
        KeySchema: [{ AttributeName: 'LockID', KeyType: 'HASH' }],
        BillingMode: 'PAY_PER_REQUEST',
      });
    });
  });

  describe('ECR Repository', () => {
    it('should create an ECR repository with scan on push', () => {
      template.hasResourceProperties('AWS::ECR::Repository', {
        RepositoryName: 'client-timesheet-app',
        ImageScanningConfiguration: { ScanOnPush: true },
        ImageTagMutability: 'MUTABLE',
      });
    });

    it('should have a lifecycle policy to keep last 10 images', () => {
      template.hasResourceProperties('AWS::ECR::Repository', {
        LifecyclePolicy: {
          LifecyclePolicyText: Match.stringLikeRegexp('imageCountMoreThan.*10'),
        },
      });
    });
  });

  describe('GitHub OIDC Provider', () => {
    it('should create an OIDC provider for GitHub Actions', () => {
      template.hasResourceProperties('Custom::AWSCDKOpenIdConnectProvider', {
        Url: 'https://token.actions.githubusercontent.com',
        ClientIDList: ['sts.amazonaws.com'],
      });
    });
  });

  describe('GitHub Actions Deploy Role', () => {
    it('should create an IAM role with OIDC trust policy', () => {
      template.hasResourceProperties('AWS::IAM::Role', {
        RoleName: 'client-timesheet-github-actions-deploy',
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: 'sts:AssumeRoleWithWebIdentity',
              Effect: 'Allow',
              Condition: Match.objectLike({
                StringEquals: {
                  'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
                },
              }),
            }),
          ]),
        }),
      });
    });

    it('should have ECR permissions', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: 'ecr:GetAuthorizationToken',
              Effect: 'Allow',
            }),
          ]),
        }),
      });
    });

    it('should have SSM permissions', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: 'ssm:SendCommand',
              Effect: 'Allow',
            }),
          ]),
        }),
      });
    });

    it('should have Lambda update permissions', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: Match.arrayWith(['lambda:UpdateFunctionCode']),
              Effect: 'Allow',
            }),
          ]),
        }),
      });
    });
  });

  describe('Outputs', () => {
    it('should export the ECR repository URL', () => {
      template.hasOutput('EcrRepositoryUrlOutput', {});
    });

    it('should export the GitHub Actions role ARN', () => {
      template.hasOutput('GitHubActionsRoleArnOutput', {});
    });

    it('should export the terraform state bucket name', () => {
      template.hasOutput('TerraformStateBucketOutput', {});
    });
  });
});
