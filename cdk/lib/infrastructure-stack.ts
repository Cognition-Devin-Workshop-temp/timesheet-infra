import * as cdk from 'aws-cdk-lib/core';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface InfrastructureStackProps extends cdk.StackProps {
  awsRegion?: string;
  environment?: string;
  instanceType?: string;
  ecrRepositoryUrl: string;
  ecrRepositoryArn: string;
  appPort?: number;
}

export class InfrastructureStack extends cdk.Stack {
  public readonly instanceId: string;
  public readonly publicIp: string;
  public readonly securityGroupId: string;

  constructor(scope: Construct, id: string, props: InfrastructureStackProps) {
    super(scope, id, props);

    const awsRegion = props.awsRegion ?? 'us-east-1';
    const environment = props.environment ?? 'production';
    const instanceTypeName = props.instanceType ?? 't3.micro';
    const appPort = props.appPort ?? 3001;
    const ecrRepositoryUrl = props.ecrRepositoryUrl;
    const ecrRepositoryArn = props.ecrRepositoryArn;

    // =========================================================================
    // VPC - Use default VPC (mirrors Terraform aws_default_vpc)
    // =========================================================================

    const vpc = ec2.Vpc.fromLookup(this, 'DefaultVpc', { isDefault: true });

    // =========================================================================
    // Security Group
    // =========================================================================

    const appSecurityGroup = new ec2.SecurityGroup(this, 'AppSecurityGroup', {
      securityGroupName: 'client-timesheet-app-sg',
      description: 'Security group for Client Timesheet App',
      vpc,
      allowAllOutbound: true,
    });

    // HTTP access
    appSecurityGroup.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(80),
      'HTTP',
    );

    // HTTPS access
    appSecurityGroup.addIngressRule(
      ec2.Peer.anyIpv4(),
      ec2.Port.tcp(443),
      'HTTPS',
    );

    cdk.Tags.of(appSecurityGroup).add('Name', 'client-timesheet-app-sg');
    cdk.Tags.of(appSecurityGroup).add('Environment', environment);
    cdk.Tags.of(appSecurityGroup).add('Project', 'client-timesheet-app');

    // =========================================================================
    // IAM Role for EC2
    // =========================================================================

    const ec2Role = new iam.Role(this, 'Ec2Role', {
      roleName: 'client-timesheet-ec2-role',
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
      ],
    });
    cdk.Tags.of(ec2Role).add('Name', 'client-timesheet-ec2-role');
    cdk.Tags.of(ec2Role).add('Environment', environment);
    cdk.Tags.of(ec2Role).add('Project', 'client-timesheet-app');

    // ECR pull policy
    ec2Role.addToPolicy(new iam.PolicyStatement({
      sid: 'ECRGetAuthToken',
      actions: ['ecr:GetAuthorizationToken'],
      resources: ['*'],
    }));
    ec2Role.addToPolicy(new iam.PolicyStatement({
      sid: 'ECRPullImages',
      actions: [
        'ecr:BatchCheckLayerAvailability',
        'ecr:GetDownloadUrlForLayer',
        'ecr:BatchGetImage',
      ],
      resources: [ecrRepositoryArn],
    }));

    // =========================================================================
    // EC2 Instance
    // =========================================================================

    const userData = ec2.UserData.forLinux();
    userData.addCommands(
      '#!/bin/bash',
      'set -e',
      'exec > >(tee /var/log/user-data.log|logger -t user-data -s 2>/dev/console) 2>&1',
      'echo "Starting user data script..."',
      'dnf update -y',
      'dnf install -y amazon-ssm-agent',
      'systemctl enable amazon-ssm-agent',
      'systemctl start amazon-ssm-agent',
      'dnf install -y docker',
      'systemctl start docker',
      'systemctl enable docker',
      'usermod -aG docker ec2-user',
      'dnf install -y aws-cli',
      'mkdir -p /opt/app',
      'mkdir -p /opt/app/data',
      `cat > /opt/app/deploy.sh << 'DEPLOY_SCRIPT'`,
      '#!/bin/bash',
      'set -e',
      `AWS_REGION="${awsRegion}"`,
      `ECR_REPOSITORY="${ecrRepositoryUrl}"`,
      `APP_PORT="${appPort}"`,
      'echo "Logging into ECR..."',
      'aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $ECR_REPOSITORY',
      'echo "Pulling latest image..."',
      'docker pull $ECR_REPOSITORY:latest',
      'echo "Stopping existing container..."',
      'docker stop client-timesheet-app 2>/dev/null || true',
      'docker rm client-timesheet-app 2>/dev/null || true',
      'echo "Starting new container..."',
      'docker run -d \\',
      '  --name client-timesheet-app \\',
      '  --restart unless-stopped \\',
      '  -p 80:$APP_PORT \\',
      '  -v /opt/app/data:/app/data \\',
      '  -e NODE_ENV=production \\',
      '  -e PORT=$APP_PORT \\',
      '  -e DATABASE_PATH=/app/data/timesheet.db \\',
      '  $ECR_REPOSITORY:latest',
      'echo "Cleaning up old images..."',
      'docker image prune -f',
      'echo "Deployment complete!"',
      'DEPLOY_SCRIPT',
      'chmod +x /opt/app/deploy.sh',
      `cat > /etc/systemd/system/client-timesheet-app.service << 'SERVICE'`,
      '[Unit]',
      'Description=Client Timesheet App',
      'After=docker.service',
      'Requires=docker.service',
      '',
      '[Service]',
      'Type=oneshot',
      'RemainAfterExit=yes',
      'ExecStart=/opt/app/deploy.sh',
      'ExecStop=/usr/bin/docker stop client-timesheet-app',
      '',
      '[Install]',
      'WantedBy=multi-user.target',
      'SERVICE',
      'systemctl daemon-reload',
      'systemctl enable client-timesheet-app',
      'echo "User data script completed successfully!"',
    );

    // Amazon Linux 2023 AMI lookup
    const machineImage = ec2.MachineImage.latestAmazonLinux2023({
      cpuType: ec2.AmazonLinuxCpuType.X86_64,
    });

    const instance = new ec2.Instance(this, 'AppInstance', {
      instanceType: new ec2.InstanceType(instanceTypeName),
      machineImage,
      vpc,
      securityGroup: appSecurityGroup,
      role: ec2Role,
      userData,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(20, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            encrypted: true,
          }),
        },
      ],
    });
    cdk.Tags.of(instance).add('Name', 'client-timesheet-app');
    cdk.Tags.of(instance).add('Environment', environment);
    cdk.Tags.of(instance).add('Project', 'client-timesheet-app');

    // =========================================================================
    // Elastic IP
    // =========================================================================

    const eip = new ec2.CfnEIP(this, 'AppEip', {
      instanceId: instance.instanceId,
      domain: 'vpc',
    });
    cdk.Tags.of(eip).add('Name', 'client-timesheet-app-eip');
    cdk.Tags.of(eip).add('Environment', environment);
    cdk.Tags.of(eip).add('Project', 'client-timesheet-app');

    // =========================================================================
    // Outputs
    // =========================================================================

    this.instanceId = instance.instanceId;
    this.publicIp = eip.attrPublicIp;
    this.securityGroupId = appSecurityGroup.securityGroupId;

    new cdk.CfnOutput(this, 'InstanceIdOutput', {
      description: 'EC2 instance ID',
      value: instance.instanceId,
    });
    new cdk.CfnOutput(this, 'InstancePublicIpOutput', {
      description: 'EC2 instance public IP (Elastic IP)',
      value: eip.attrPublicIp,
    });
    new cdk.CfnOutput(this, 'AppUrlOutput', {
      description: 'Application URL',
      value: `http://${eip.attrPublicIp}`,
    });
    new cdk.CfnOutput(this, 'SecurityGroupIdOutput', {
      description: 'Security group ID',
      value: appSecurityGroup.securityGroupId,
    });
  }
}
