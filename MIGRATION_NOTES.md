# Terraform to AWS CDK Migration Notes

This document maps the Terraform resources in `terraform/` to their AWS CDK (TypeScript) equivalents in `cdk/`.

## Stack Mapping

| Terraform Module | CDK Stack | File |
|-----------------|-----------|------|
| `terraform/bootstrap/` | `ClientTimesheetBootstrap` | `cdk/lib/bootstrap-stack.ts` |
| `terraform/infrastructure/` | `ClientTimesheetInfrastructure` | `cdk/lib/infrastructure-stack.ts` |
| `terraform/serverless/` | `ClientTimesheetServerless` | `cdk/lib/serverless-stack.ts` |

---

## Resource Mapping

### Bootstrap Stack

| Terraform Resource | CDK Construct | Notes |
|-------------------|---------------|-------|
| `aws_s3_bucket.terraform_state` | `s3.Bucket` | Versioning, SSE, and public access block configured via Bucket props |
| `aws_s3_bucket_versioning.terraform_state` | (inline) `versioned: true` | CDK merges versioning config into the Bucket construct |
| `aws_s3_bucket_server_side_encryption_configuration.terraform_state` | (inline) `encryption: S3_MANAGED` | CDK merges SSE config into the Bucket construct |
| `aws_s3_bucket_public_access_block.terraform_state` | (inline) `blockPublicAccess: BLOCK_ALL` | CDK merges block-public-access into the Bucket construct |
| `aws_dynamodb_table.terraform_locks` | `dynamodb.Table` | Direct 1:1 mapping |
| `aws_ecr_repository.app` | `ecr.Repository` | Lifecycle policy is a prop; `force_delete` maps to `emptyOnDelete` + `DESTROY` removal policy |
| `aws_ecr_lifecycle_policy.app` | (inline) `lifecycleRules` | CDK merges lifecycle rules into Repository construct |
| `aws_iam_openid_connect_provider.github_actions` | `iam.OpenIdConnectProvider` | Direct mapping |
| `aws_iam_role.github_actions_deploy` | `iam.Role` with `FederatedPrincipal` | Trust policy uses `FederatedPrincipal` with conditions |
| `aws_iam_role_policy.github_actions_ecr` | `role.addToPolicy(PolicyStatement)` | Inline policies become `addToPolicy()` calls |
| `aws_iam_role_policy.github_actions_ec2` | `role.addToPolicy(PolicyStatement)` | Same pattern |
| `aws_iam_role_policy.github_actions_ssm` | `role.addToPolicy(PolicyStatement)` | Same pattern |
| `aws_iam_role_policy.github_actions_lambda` | `role.addToPolicy(PolicyStatement)` | Same pattern |
| `aws_iam_role_policy.github_actions_s3` | `role.addToPolicy(PolicyStatement)` | Same pattern |
| `aws_iam_role_policy.github_actions_ecs` | `role.addToPolicy(PolicyStatement)` | Same pattern |

### Infrastructure Stack

| Terraform Resource | CDK Construct | Notes |
|-------------------|---------------|-------|
| `aws_default_vpc.default` | `ec2.Vpc.fromLookup(isDefault: true)` | CDK imports existing default VPC via context lookup |
| `aws_default_subnet.default` | (handled by VPC lookup) | CDK auto-selects subnets from the VPC |
| `aws_security_group.app` | `ec2.SecurityGroup` | Ingress rules added via `addIngressRule()`; egress is `allowAllOutbound: true` |
| `aws_iam_role.ec2_role` | `iam.Role` | Service principal `ec2.amazonaws.com` |
| `aws_iam_role_policy.ecr_policy` | `role.addToPolicy(PolicyStatement)` | Inline ECR pull permissions |
| `aws_iam_role_policy_attachment.ssm_managed_instance` | `managedPolicies` array | `AmazonSSMManagedInstanceCore` attached in Role constructor |
| `aws_iam_instance_profile.ec2_profile` | (auto-created) | CDK auto-creates instance profile when `role` is set on EC2 Instance |
| `aws_instance.app` | `ec2.Instance` | AMI lookup via `MachineImage.latestAmazonLinux2023()` |
| `aws_eip.app` | `ec2.CfnEIP` | Uses L1 construct for direct instance association |
| `data.aws_ami.amazon_linux_2023` | `ec2.MachineImage.latestAmazonLinux2023()` | CDK handles AMI lookup automatically |
| `data.aws_availability_zones.available` | (handled by VPC lookup) | CDK resolves AZs from VPC context |

### Serverless Stack

| Terraform Resource | CDK Construct | Notes |
|-------------------|---------------|-------|
| `aws_dynamodb_table.users` | `dynamodb.Table` | Direct 1:1 mapping |
| `aws_dynamodb_table.clients` | `dynamodb.Table` + `addGlobalSecondaryIndex()` | GSI added via method call |
| `aws_dynamodb_table.work_entries` | `dynamodb.Table` + 2x `addGlobalSecondaryIndex()` | Two GSIs added via method calls |
| `aws_s3_bucket.frontend` | `s3.Bucket` | Website hosting config is inline |
| `aws_s3_bucket_website_configuration.frontend` | (inline) `websiteIndexDocument`/`websiteErrorDocument` | Merged into Bucket construct |
| `aws_s3_bucket_public_access_block.frontend` | (inline) `blockPublicAccess` | Merged into Bucket construct |
| `aws_s3_bucket_policy.frontend` | (auto-generated) `publicReadAccess: true` | CDK generates the bucket policy automatically |
| `aws_iam_role.lambda_role` | `iam.Role` | Service principal `lambda.amazonaws.com` |
| `aws_iam_role_policy.lambda_dynamodb` | `role.addToPolicy(PolicyStatement)` | DynamoDB access on table + index ARNs |
| `aws_iam_role_policy_attachment.lambda_logs` | `managedPolicies` array | `AWSLambdaBasicExecutionRole` in Role constructor |
| `aws_lambda_function.api` | `lambda.Function` | `Code.fromAsset()` replaces `filename`/`source_code_hash` |
| `aws_lambda_function_url.api` | `lambdaFunction.addFunctionUrl()` | Method on Function construct |
| `aws_apigatewayv2_api.api` | `apigatewayv2.HttpApi` | CORS config inline |
| `aws_apigatewayv2_integration.lambda` | `HttpLambdaIntegration` | From `aws-apigatewayv2-integrations` |
| `aws_apigatewayv2_route.default` | `httpApi.addRoutes()` | Routes added via method; `$default` route mapped to `/{proxy+}` + `/` |
| `aws_apigatewayv2_stage.default` | (auto-created) | HttpApi auto-creates `$default` stage with auto-deploy |
| `aws_lambda_permission.api_gateway` | (auto-created) | CDK auto-adds invoke permission when integration is created |
| `data.aws_vpc.default` | `ec2.Vpc.fromLookup(isDefault: true)` | Context-based lookup |
| `data.aws_subnets.default` | (handled by VPC lookup) | CDK resolves subnets from VPC |
| `aws_security_group.sonarqube` | `ec2.SecurityGroup` | Conditional via `if (enableSonarqube)` |
| `aws_security_group.efs` | `ec2.SecurityGroup` | NFS ingress from SonarQube SG |
| `aws_ecs_cluster.sonarqube` | `ecs.Cluster` | Fargate capacity providers enabled |
| `aws_ecs_cluster_capacity_providers.sonarqube` | (inline) `enableFargateCapacityProviders: true` | Merged into Cluster construct |
| `aws_iam_role.ecs_task_execution` | (auto-created) | CDK auto-creates execution role for FargateTaskDefinition |
| `aws_iam_role_policy_attachment.ecs_task_execution` | (auto-created) | Auto-attached by CDK |
| `aws_iam_role_policy.ecs_cloudwatch_logs` | (auto-created via LogDriver) | CDK grants log permissions when `awsLogs` driver is used |
| `aws_efs_file_system.sonarqube` | `efs.FileSystem` | Direct mapping |
| `aws_efs_mount_target.sonarqube` | (auto-created) | CDK auto-creates mount targets when EFS is in a VPC with subnets |
| `aws_ecs_task_definition.sonarqube` | `ecs.FargateTaskDefinition` | Container added via `addContainer()` |
| `aws_ecs_service.sonarqube` | `ecs.FargateService` | `capacityProviderStrategies` for Fargate Spot |

---

## Behavioral Differences

| Aspect | Terraform | CDK | Impact |
|--------|-----------|-----|--------|
| **State Management** | Explicit S3 backend with DynamoDB lock table | CloudFormation-managed state (no separate state bucket needed for CDK itself) | CDK state bucket is retained for backward compatibility but CDK deployments use CloudFormation |
| **Resource Naming** | Explicit `name` on most resources | CDK generates unique physical names unless overridden | We explicitly set names to match Terraform where possible |
| **Removal Policy** | `force_destroy = true` | `removalPolicy: DESTROY` + `autoDeleteObjects: true` | CDK adds a custom Lambda for auto-deleting S3 objects on stack deletion |
| **IAM Instance Profile** | Explicitly created | Auto-created by `ec2.Instance` when role is set | Same end result; CDK manages lifecycle |
| **Lambda Permissions** | Explicit `aws_lambda_permission` | Auto-generated by HttpApi integration | CDK creates the permission automatically |
| **API Gateway Stage** | Explicit `aws_apigatewayv2_stage` resource | Auto-created by `HttpApi` with `$default` stage | Auto-deploy enabled by default |
| **API Gateway Route** | Single `$default` catch-all route | `/{proxy+}` + `/` routes | Equivalent behavior; HttpApi doesn't support `$default` route key directly |
| **ECS Task Execution Role** | Explicitly created with CloudWatch policy | Auto-created by `FargateTaskDefinition` | CDK adds required permissions automatically |
| **EFS Mount Targets** | Explicit with `count` for subnet selection | Auto-created by `efs.FileSystem` based on VPC subnets | CDK manages mount target placement |
| **Conditional Resources** | `count = var.enable_sonarqube ? 1 : 0` | TypeScript `if (enableSonarqube)` block | Same behavior; CDK uses native language conditionals |
| **S3 Bucket Policy** | Explicit `aws_s3_bucket_policy` JSON | `publicReadAccess: true` generates equivalent policy | CDK auto-generates the public-read bucket policy |
| **Tags** | `merge(local.tags, {...})` per resource | `cdk.Tags.of(scope).add()` with tag propagation | CDK cascades tags to child constructs automatically |

---

## Verification Steps

### Prerequisites
```bash
cd cdk
npm install
```

### 1. Build the CDK Project
```bash
npm run build
```

### 2. Run Unit Tests
```bash
npm test
```
All 55 tests should pass, verifying that the synthesized CloudFormation matches expected resource configurations.

### 3. Synthesize CloudFormation Templates
```bash
npx cdk synth
```
This outputs CloudFormation JSON for all three stacks. Review the output to confirm resource parity with Terraform.

### 4. Diff Against Deployed Infrastructure (if applicable)
```bash
npx cdk diff
```
Shows what would change if the CDK stacks were deployed over existing infrastructure.

### 5. Compare Resources Side-by-Side
For each Terraform module, run `terraform state list` and compare with `npx cdk synth | jq '.Resources | keys[]'` to verify all resources are present.

### 6. Deploy to a Test Environment
```bash
export CDK_DEFAULT_ACCOUNT=<your-account-id>
export CDK_DEFAULT_REGION=us-east-1
npx cdk deploy --all --require-approval broadening
```

### 7. Post-Deployment Validation
- Verify EC2 instance is running with correct security group rules
- Confirm Lambda function responds at its function URL
- Check DynamoDB tables exist with correct schemas and GSIs
- Validate API Gateway endpoint returns expected responses
- Verify SonarQube ECS service is running (if enabled)
- Confirm Elastic IP is associated with the EC2 instance

---

## File Structure

```
cdk/
├── bin/
│   └── cdk.ts                         # App entry point defining all stacks
├── lib/
│   ├── bootstrap-stack.ts             # S3, DynamoDB, ECR, OIDC, IAM
│   ├── infrastructure-stack.ts        # VPC, SG, EC2, EIP, IAM
│   └── serverless-stack.ts            # DynamoDB, S3, Lambda, APIGW, ECS/Fargate
├── test/
│   ├── bootstrap-stack.test.ts        # Unit tests for bootstrap resources
│   ├── infrastructure-stack.test.ts   # Unit tests for infrastructure resources
│   └── serverless-stack.test.ts       # Unit tests for serverless resources
├── cdk.json
├── package.json
└── tsconfig.json
```
