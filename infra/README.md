# BorrowBox on AWS: Infrastructure (DSO303)

All AWS infrastructure for BorrowBox is defined with Terraform in this folder and
deployed to **eu-north-1 (Stockholm)**. The application is deployed to Elastic
Beanstalk by GitHub Actions using OIDC (no stored AWS keys).

## Architecture

```mermaid
flowchart LR
  user([Student browser])
  gh([GitHub Actions])

  subgraph edge[Global edge]
    cf[CloudFront<br/>HTTPS, caches /assets/*<br/>adds X-Origin-Verify]
  end

  subgraph vpc[VPC 10.20.0.0/16 - 2 AZs]
    subgraph pub[Public subnets]
      alb[Application Load Balancer<br/>SG: CloudFront prefix list only]
      nat[NAT gateway<br/>single, cost-saving]
    end
    subgraph app[Private app subnets]
      eb[Elastic Beanstalk ASG<br/>t3.micro x2..4<br/>Node 22 API + React app<br/>outbox relay + jobs consumer]
    end
    subgraph db[Private DB subnets - no internet route]
      rds[(RDS PostgreSQL 17<br/>Multi-AZ, TLS forced)]
    end
    s3ep[S3 gateway endpoint]
  end

  s3[(S3 photos<br/>private, presigned GET)]
  sm[Secrets Manager<br/>db-credentials, app]
  fifo[[SQS events.fifo<br/>+ DLQ]]
  jobs[[SQS jobs<br/>+ DLQ]]
  lambda[Lambda notify<br/>arm64, outside VPC]
  ses[SES<br/>sandbox, verified identities]
  sched[EventBridge Scheduler<br/>rate 15 min]
  cw[CloudWatch logs, 13 alarms,<br/>dashboard, budget]
  sns[SNS alerts -> email]

  user -->|HTTPS| cf -->|HTTP + secret header| alb --> eb
  eb -->|5432 TLS| rds
  eb -->|via endpoint| s3ep --> s3
  user -.->|presigned URL, 5 min| s3
  eb --> sm
  eb -->|outbox relay| fifo --> lambda --> ses -->|email| user
  sched --> jobs --> eb
  eb -->|SES API: verify / reset mails| ses
  eb --> nat
  eb & lambda & rds --> cw --> sns
  gh -->|OIDC AssumeRole| eb
```

### Request and event flows

| Flow | Path |
|---|---|
| Page load | Browser → CloudFront (HTTPS) → ALB → nginx → Node (serves `web/index.html`, `/assets/*` cached at the edge) |
| API call | Same path; `/api/*` is never cached (CachingDisabled policy) |
| Photo | API response contains a signed `/api/photos/<key>?exp&sig` link → API checks HMAC + expiry → 302 to an S3 **presigned** URL valid 5 min → browser downloads from S3. Bucket stays private. |
| Borrow request email | API writes the loan **and** an `outbox_events` row in one DB transaction → relay (every instance, `SKIP LOCKED`) sends to **SQS FIFO** (group = loanId, dedup = eventId) with recipients' emails → **Lambda** renders → **SES** sends. Failures retry, then go to the DLQ (alarm). |
| Reminders | **EventBridge Scheduler** every 15 min → message in the **jobs** queue → exactly one API instance receives it → runs due-soon / overdue / expiry jobs (idempotent) → events → email flow above |
| Deploy | Push to `main` → tests → build bundle → OIDC role → upload to S3 → EB rolling deploy with an additional batch (capacity never drops) → predeploy hook runs `prisma migrate deploy` + seed → smoke test |

## Layout

```
infra/
  bootstrap/            S3 bucket for Terraform state (local state, apply once)
  modules/
    network/            VPC, subnets x3 tiers x2 AZs, IGW, NAT, routes, S3 endpoint, SGs, flow logs
    database/           RDS PostgreSQL, subnet + parameter group, Secrets Manager credentials
    storage/            private photos bucket
    messaging/          SQS FIFO + DLQ, jobs queue + DLQ, SES identities, Lambda, Scheduler
    compute/            Elastic Beanstalk app/env, IAM roles, app secret, CloudFront
    monitoring/         SNS, 13 CloudWatch alarms, dashboard, budget
    cicd/               GitHub OIDC provider, deploy role, artifacts bucket
  environments/dev/     root module wiring the modules; S3 backend
  lambda/notify/        Lambda source (Node 22, SDK v3 from the runtime)
  scripts/tf.sh         runs terraform with refreshing credentials from an AWS profile
  scripts/build-eb-bundle.sh   builds the EB zip (used by CI)
```

## Security decisions

- **No secrets in code, tfvars, state or git.** The DB password and JWT secret are
  `ephemeral` random values written with *write-only* arguments (`password_wo`,
  `secret_string_wo`) straight to RDS / Secrets Manager; Terraform state never
  contains them. Instances read them at startup with their IAM role.
  *Documented exception:* the CloudFront origin-verify token must be known to
  Terraform (it is a CloudFront header value) and therefore is in the encrypted,
  versioned, private state bucket. It is not an authentication credential for users.
- **Network isolation:** instances have no public IP; the DB subnets have no route
  to the internet; DB SG accepts 5432 only from the app SG; app SG accepts only the ALB SG;
  ALB SG accepts only CloudFront's managed prefix list, and the app additionally
  requires the secret `X-Origin-Verify` header (the prefix list is shared by all
  CloudFront customers). The default SG is emptied. Rejected flows are logged.
- **Least-privilege IAM:** instance role limited to `items/*` in the photos bucket,
  its two queues, its two secrets, and `ses:SendEmail` only *from* the sender
  address. Lambda can only consume its queue and send from the sender address. The
  GitHub role is trusted only for this repo's `main` branch: `repo:TandinZangmo456@141105423/DSO303_Finals@1475957380:ref:refs/heads/main` (the repo uses GitHub's immutable OIDC subjects, which include the owner and repo IDs, so a re-created repo with the same name would not match).
- **Encryption:** RDS storage encrypted + `rds.force_ssl=1`; S3 SSE + TLS-only bucket
  policies; SQS SSE; IMDSv2 required on instances.

## Running it

Prerequisites: Terraform ≥ 1.11, AWS CLI v2 signed in to an IAM user/role profile
(never root): `aws login --profile Rabten`.

```bash
# 1. State bucket (once)
cd infra/bootstrap && ../scripts/tf.sh init && ../scripts/tf.sh apply

# 2. Environment
cd ../environments/dev
cp terraform.tfvars.example terraform.tfvars   # fill in emails / CNAME prefix
../../scripts/tf.sh init
../../scripts/tf.sh plan -out=dev.tfplan
../../scripts/tf.sh apply dev.tfplan
```

After the first apply:

1. Every address in `ses_identities_to_verify` receives an AWS email; **click the link**
   (SES sandbox only delivers to verified addresses).
2. Confirm the SNS subscription email sent to `alarm_email`.
3. Set the GitHub repository variables from `terraform output`
   (`AWS_DEPLOY_ROLE_ARN`, `EB_ARTIFACTS_BUCKET`, `EB_APPLICATION_NAME`,
   `EB_ENVIRONMENT_NAME`, `APP_URL`) and push to `main`, or deploy a locally built bundle
   (`infra/scripts/build-eb-bundle.sh`).

Create the first admin without putting the password anywhere persistent (SSM
Session Manager, no SSH key or open port needed):

```bash
aws ssm start-session --target <instance-id> --profile Rabten --region eu-north-1
sudo -i; cd /var/app/current
eval "$(/opt/elasticbeanstalk/bin/get-config environment | jq -r 'to_entries[] | "export \(.key)=\(.value|@sh)"')"
read -rsp "Admin password: " SEED_ADMIN_PASSWORD; export SEED_ADMIN_PASSWORD
SEED_ADMIN_EMAIL=admin@rub.edu.bt node -e 'import("./dist/core/aws/secrets.js").then(m=>m.loadAwsSecrets()).then(()=>import("./prisma/seed.js"))'
```

## Cost (eu-north-1, approximate, running 24/7)

| Item | ~USD / month |
|---|---|
| NAT gateway (1) + data | 34 |
| RDS db.t4g.micro Multi-AZ, 20 GB gp3 | 25 |
| Application Load Balancer | 18 |
| 2 × t3.micro | 16 |
| CloudWatch, Secrets Manager (2), SQS, Lambda, S3, CloudFront | 3–5 |
| **Total** | **≈ 95 (≈ $3/day)** |

Cost choices: one NAT instead of one per AZ (trade-off: an AZ outage takes away
egress for the other AZ); Lambda outside the VPC (no extra NAT traffic / ENIs);
S3 gateway endpoint (free, keeps photo traffic off the NAT); smallest
instance classes; 7–14 day log retention; budget alarm.

## Teardown

```bash
cd infra/environments/dev && ../../scripts/tf.sh destroy
```

Left behind on purpose / by AWS, delete manually if needed:

| Leftover | Why | Remove |
|---|---|---|
| `borrowbox-tfstate-…` bucket | `prevent_destroy`; holds state | empty all versions, then remove `prevent_destroy` and `terraform destroy` in `bootstrap/` |
| `elasticbeanstalk-eu-north-1-<account>` bucket | created by EB itself | S3 console: empty + delete |
| `/aws/elasticbeanstalk/…` log groups | EB may recreate after the destroy | CloudWatch console |
| RDS automated snapshots | none kept (`skip_final_snapshot`) | - |
| Secrets | deleted immediately (`recovery_window_in_days = 0`) | - |

## Known limitations

- SES sandbox: email only to verified addresses, 200/day. Production needs a
  sandbox exit request and a verified domain (DKIM).
- CloudFront default certificate (`*.cloudfront.net`); a custom domain needs ACM in us-east-1 + Route 53.
- Single NAT gateway (see cost section).
- Telegram notifier is not deployed on AWS (emails cover all notifications).
