#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { BootstrapStack } from '../lib/bootstrap-stack';
import { InfrastructureStack } from '../lib/infrastructure-stack';
import { ServerlessStack } from '../lib/serverless-stack';

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION || 'us-east-1',
};

const bootstrapStack = new BootstrapStack(app, 'ClientTimesheetBootstrap', {
  env,
  description: 'Bootstrap resources: S3 state bucket, DynamoDB lock table, ECR, GitHub OIDC',
});

const infrastructureStack = new InfrastructureStack(app, 'ClientTimesheetInfrastructure', {
  env,
  description: 'EC2-based hosting: VPC, Security Groups, IAM, EC2 instance, Elastic IP',
  ecrRepositoryArn: bootstrapStack.ecrRepositoryArn,
  ecrRepositoryUrl: bootstrapStack.ecrRepositoryUrl,
});
infrastructureStack.addDependency(bootstrapStack);

const serverlessStack = new ServerlessStack(app, 'ClientTimesheetServerless', {
  env,
  description: 'Serverless: DynamoDB, Lambda, API Gateway, S3 frontend, SonarQube on Fargate',
});

app.synth();
