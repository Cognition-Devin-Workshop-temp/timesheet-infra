import * as cdk from 'aws-cdk-lib/core';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { InfrastructureStack } from '../lib/infrastructure-stack';

describe('InfrastructureStack', () => {
  let template: Template;

  beforeAll(() => {
    const app = new cdk.App();
    const stack = new InfrastructureStack(app, 'TestInfrastructureStack', {
      env: { account: '123456789012', region: 'us-east-1' },
      ecrRepositoryArn: 'arn:aws:ecr:us-east-1:123456789012:repository/client-timesheet-app',
      ecrRepositoryUrl: '123456789012.dkr.ecr.us-east-1.amazonaws.com/client-timesheet-app',
    });
    template = Template.fromStack(stack);
  });

  describe('Security Group', () => {
    it('should create a security group with HTTP ingress', () => {
      template.hasResourceProperties('AWS::EC2::SecurityGroup', {
        GroupDescription: 'Security group for Client Timesheet App',
        SecurityGroupIngress: Match.arrayWith([
          Match.objectLike({
            FromPort: 80,
            ToPort: 80,
            IpProtocol: 'tcp',
            CidrIp: '0.0.0.0/0',
          }),
        ]),
      });
    });

    it('should create a security group with HTTPS ingress', () => {
      template.hasResourceProperties('AWS::EC2::SecurityGroup', {
        SecurityGroupIngress: Match.arrayWith([
          Match.objectLike({
            FromPort: 443,
            ToPort: 443,
            IpProtocol: 'tcp',
            CidrIp: '0.0.0.0/0',
          }),
        ]),
      });
    });

    it('should NOT have SSH ingress (uses SSM)', () => {
      const sgs = template.findResources('AWS::EC2::SecurityGroup');
      Object.values(sgs).forEach((sg: any) => {
        const ingress = sg.Properties?.SecurityGroupIngress ?? [];
        ingress.forEach((rule: any) => {
          expect(rule.FromPort).not.toBe(22);
        });
      });
    });
  });

  describe('IAM Role for EC2', () => {
    it('should create an EC2 role with SSM managed policy', () => {
      template.hasResourceProperties('AWS::IAM::Role', {
        RoleName: 'client-timesheet-ec2-role',
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: 'sts:AssumeRole',
              Principal: { Service: 'ec2.amazonaws.com' },
            }),
          ]),
        }),
        ManagedPolicyArns: Match.arrayWith([
          Match.objectLike({
            'Fn::Join': Match.arrayWith([
              Match.arrayWith([
                Match.stringLikeRegexp('AmazonSSMManagedInstanceCore'),
              ]),
            ]),
          }),
        ]),
      });
    });

    it('should have ECR pull permissions', () => {
      template.hasResourceProperties('AWS::IAM::Policy', {
        PolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Action: Match.arrayWith(['ecr:BatchCheckLayerAvailability']),
              Effect: 'Allow',
            }),
          ]),
        }),
      });
    });
  });

  describe('EC2 Instance', () => {
    it('should create a t3.micro instance', () => {
      template.hasResourceProperties('AWS::EC2::Instance', {
        InstanceType: 't3.micro',
      });
    });

    it('should have a 20GB encrypted gp3 root volume', () => {
      template.hasResourceProperties('AWS::EC2::Instance', {
        BlockDeviceMappings: Match.arrayWith([
          Match.objectLike({
            Ebs: Match.objectLike({
              VolumeSize: 20,
              VolumeType: 'gp3',
              Encrypted: true,
            }),
          }),
        ]),
      });
    });

    it('should have user data configured', () => {
      template.hasResourceProperties('AWS::EC2::Instance', {
        UserData: Match.anyValue(),
      });
    });

    it('should be tagged with Project tag', () => {
      template.hasResourceProperties('AWS::EC2::Instance', {
        Tags: Match.arrayWith([
          Match.objectLike({ Key: 'Project', Value: 'client-timesheet-app' }),
        ]),
      });
    });
  });

  describe('Elastic IP', () => {
    it('should create an EIP attached to the instance', () => {
      template.hasResourceProperties('AWS::EC2::EIP', {
        Domain: 'vpc',
      });
    });
  });

  describe('Instance Profile', () => {
    it('should create an instance profile', () => {
      template.hasResource('AWS::IAM::InstanceProfile', {});
    });
  });

  describe('Outputs', () => {
    it('should output the instance ID', () => {
      template.hasOutput('InstanceIdOutput', {});
    });

    it('should output the public IP', () => {
      template.hasOutput('InstancePublicIpOutput', {});
    });

    it('should output the app URL', () => {
      template.hasOutput('AppUrlOutput', {});
    });

    it('should output the security group ID', () => {
      template.hasOutput('SecurityGroupIdOutput', {});
    });
  });
});
