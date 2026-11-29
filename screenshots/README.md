# Evidence screenshots: BorrowBox on AWS (DSO303)

Console screenshots were captured from the AWS Management Console (region
eu-north-1, IAM user `Rabten`, never root) after `terraform apply`. No secret
values, passwords or access keys appear in any image. Secrets Manager is shown by
name only.

## AWS console

| # | File | What it shows | Requirement |
|---|---|---|---|
| 01 | `01-s3-tfstate-bucket-block-public-access.png` | Terraform state bucket, Block all public access = On, TLS-only bucket policy | Remote state, IaC |
| 02 | `02-vpc-details-cidr-10.20.0.0-16.png` | Custom VPC `borrowbox-dev-vpc`, CIDR 10.20.0.0/16, DNS enabled, not the default VPC | Custom VPC |
| 03 | `03-vpc-resource-map-6-subnets-2-azs.png` | 6 subnets: public, app (private), db (private) in eu-north-1a and 1b | 2 AZs, 3 tiers |
| 04 | `04-vpc-resource-map-route-tables-igw-nat-s3-endpoint.png` | Public RT → IGW; app RT → NAT + S3 gateway endpoint; **db RT has no internet route** | Network isolation |
| 05 | `05-sg-db-inbound-5432-only-from-app-sg.png` | DB SG: only TCP 5432 from the app SG | RDS reachable only from EB |
| 06 | `06-sg-alb-inbound-80-only-from-cloudfront-prefix-list.png` | ALB SG: only port 80 from the CloudFront origin-facing prefix list | No direct ALB access |
| 07 | `07-sg-app-inbound-only-from-alb-sg.png` | App (EB instance) SG: only port 80 from the ALB SG | Instances not exposed |
| 08 | `08-vpc-single-nat-gateway.png` | One NAT gateway (cost decision, documented) | Private egress |
| 09 | `09-s3-buckets-tfstate-photos-artifacts.png` | The three project buckets: state, photos, CI artifacts | S3 |
| 10 | `10-s3-photos-bucket-block-all-public-access.png` | Photos bucket fully private (served via 5-min presigned URLs) | Private S3 + presigned URLs |
| 11 | `11-rds-postgres-summary-available.png` | RDS PostgreSQL `borrowbox-dev-postgres`, db.t4g.micro, Available | Standalone RDS |
| 12 | `12-rds-config-multi-az-encrypted-gp3.png` | **Multi-AZ: Yes** (standby in eu-north-1a), encryption enabled, gp3, autoscaling to 50 GiB, password masked | Multi-AZ, encryption |
| 13 | `13-secrets-manager-two-secrets-names-only.png` | `borrowbox-dev/db-credentials` and `borrowbox-dev/app` (names and descriptions only) | Secrets Manager |
| 14 | `14-sqs-queues-fifo-events-jobs-dlqs.png` | `events.fifo` + DLQ, `jobs` + DLQ; the jobs queue already holds scheduler ticks | SQS |
| 15 | `15-lambda-notify-overview-sqs-trigger.png` | Lambda `borrowbox-dev-notify` with SQS trigger | SQS → Lambda |
| 16 | `16-lambda-trigger-events-fifo-enabled.png` | Trigger `borrowbox-dev-events.fifo`, state Enabled | SQS → Lambda |
| 17 | `17-ses-identities-both-verified.png` | SES sender 02230289 and recipient 02230310 both **Verified** (sandbox) | SES |
| 18 | `18-eventbridge-scheduler-rate-15min-enabled.png` | Schedule `borrowbox-dev-loan-jobs`, rate(15 minutes), Asia/Thimphu, Enabled | EventBridge Scheduler |
| 19 | `19-iam-github-oidc-identity-provider.png` | OIDC identity provider `token.actions.githubusercontent.com` | CI/CD without keys |
| 20 | `20-iam-deploy-role-trust-policy-repo-main-only.png` | Deploy role trust: `aud = sts.amazonaws.com`, `sub = repo:TandinZangmo456@141105423/DSO303_Finals@1475957380:ref:refs/heads/main` (GitHub immutable subject with owner/repo IDs) | OIDC least privilege |
| 21 | `21-eb-environment-health-ok-node22-al2023.png` | Elastic Beanstalk `borrowbox-dev`: Health Ok, Node.js 22 on Amazon Linux 2023, running our deployed version | EB |
| 22 | `22-eb-enhanced-health-2-instances-ok.png` | Enhanced health: 2 instances Ok (one per AZ, t3.micro, private subnets) | Load-balanced, autoscaled |
| 23 | `23-cloudfront-distribution-https-default-cert.png` | CloudFront `borrowbox-dev-cdn` (HTTPS on `*.cloudfront.net`, HTTP/3) | HTTPS edge |
| 24 | `24-cloudfront-behaviors-assets-cached-redirect-https.png` | Behaviors: `/assets/*` cached, default not cached; viewer HTTP → HTTPS redirect. (Origins tab deliberately not captured: it displays the origin-verify header value.) | CloudFront |
| 25 | `25-cloudwatch-dashboard-alarms-all-ok.png` | Dashboard `borrowbox-dev-overview`: alarm status (all OK), EB health, ALB requests, latency, RDS | CloudWatch |
| 26 | `26-cloudwatch-dashboard-rds-sqs-lambda-metrics.png` | Event pipeline (SQS sent), Lambda invocations / 0 errors / duration | CloudWatch |
| 27 | `27-lambda-log-email-sent-loanrequested-correlation-id.png` | Lambda log `email sent` for `LoanRequested` ("New borrow request: Football boot") with the API's correlation id | **End-to-end: request → SQS → Lambda → SES** |
| 28 | `28-app-login-via-cloudfront-https.png` | Live app served through CloudFront | Working deployed app |
| 29 | `29-sns-alerts-subscription-confirmed.png` | SNS topic `borrowbox-dev-alerts`, email subscription **Confirmed** | Alarms → SNS |
| 30 | `30-github-actions-run-success-test-deploy.png` | GitHub Actions run #4 **Success**: test (103 tests pass) → deploy | CI/CD |
| 31 | `31-github-actions-deploy-steps-oidc-rolling-smoke-test.png` | Deploy steps: build bundle, **OIDC credentials (no keys)**, upload + app version, rolling deploy, smoke test via CloudFront | CI/CD, OIDC |
| 32 | `32-eb-health-ok-running-ci-version.png` | EB Health Ok, running version `ca448a007117-4-1` (built and deployed by GitHub Actions) | Automated deploy |
| 33 | `33-ssm-session-admin-created-password-hidden.png` | First admin created through **SSM Session Manager** (no SSH key, no open port): password typed with `read -s`, never shown or stored except as an Argon2 hash; session then terminated | Secure admin bootstrap |

## Terminal outputs (`terminal/`)

| File | Content |
|---|---|
| `01-bootstrap-plan.txt`, `02-bootstrap-apply.txt` | State bucket bootstrap |
| `03-dev-plan.txt` | First full plan: 101 resources, secrets shown only as `(write-only attribute)` |
| `04-dev-apply.txt` | First apply (85 created; stopped at an EB option, fixed) |
| `05-dev-plan-retry.txt`, `06-dev-apply-retry.txt` | Second plan/apply (EB health-config field, fixed) |
| `08-dev-plan-retry2.txt`, `09-dev-apply-final.txt` | Final plan/apply: `Apply complete! Resources: 16 added` |
| `10-e2e-borrow-request-trace.txt` | One borrow request traced by correlation id: API `POST /api/loans` → Lambda `email sent` ~3 s later (emails redacted) |
| `11-security-checks.txt` | CloudFront 200 + HSTS; HTTP→HTTPS 301; direct ALB blocked; unsigned S3 403; RDS not reachable |
| `12`–`17` (`dev-plan/apply-oidc-subject`, `-deploy-permissions`, `-cfn-template`) | CI/CD fixes: OIDC subject format, deploy-role permissions found from failed runs + CloudTrail (each 1 in-place change) |
| `18-eb-rolling-deploy-from-github-actions.txt` | EB event timeline of the GitHub Actions rolling deploy (additional batch launched, 2 batches, excess instance removed) |
| `07-terraform-outputs.txt` | `terraform output` (URLs, names; secret ARNs omitted) |
