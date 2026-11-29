#!/usr/bin/env python3
"""Generates borrowbox-aws-architecture.json for the Cloud Architecture Lab
(format "aws-architecture-lab", version 2). Mirrors infra/ (Terraform, dev env).
Run: python3 build-aws-architecture-json.py
"""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

# NAT_PER_AZ=0 -> as deployed (single NAT); NAT_PER_AZ=1 -> one NAT per AZ (survives an AZ outage)
NAT_PER_AZ = os.environ.get("NAT_PER_AZ", "0") == "1"

nodes, edges = [], []


def boundary(id_, kind, label, x, y, w, h, z, cidr=None):
    data = {"label": label, "boundaryType": kind, "width": w, "height": h}
    if cidr:
        data["cidr"] = cidr
    nodes.append({
        "id": id_, "type": "boundaryNode", "position": {"x": x, "y": y},
        "data": data, "style": {"width": w, "height": h},
        "draggable": True, "selectable": True, "zIndex": z,
        "measured": {"width": w, "height": h},
    })


def svc(id_, service, category, label, x, y, az="Multi-AZ", subnet="global",
        replicas=1, multi_az=True, notes=None, **extra):
    data = {"serviceId": service, "label": label, "category": category,
            "health": "healthy", "az": az, "subnet": subnet,
            "replicas": replicas, "multiAz": multi_az}
    if notes:
        data["notes"] = notes
    data.update(extra)
    nodes.append({"id": id_, "type": "serviceNode", "position": {"x": x, "y": y}, "data": data})


def edge(src, dst, protocol, kind="synchronous", critical=True, timeout=2000,
         step=None, action=None, relationship=None, annotation=False):
    data = {"protocol": protocol, "interactionType": kind,
            "isCriticalDependency": critical, "timeoutMs": timeout}
    # `action` is NOT emitted: the simulator validates it against each target
    # service's supported operations; descriptions stay here as documentation.
    if step is not None:
        data["stepNumber"] = step
    if relationship:
        data["relationship"] = relationship
    if annotation:
        data["referenceAnnotation"] = True
    edges.append({"id": f"edge-{src}-{dst}", "source": src, "target": dst, "type": "custom",
                  "markerEnd": {"type": "arrowclosed", "color": "#94A3B8"}, "data": data})



def role(name, principal, statements):
    """IAM role in the simulator's format (mirrors the Terraform policies)."""
    return {"id": name,
            "trustPolicy": {"id": f"{name}-trust", "kind": "trust", "statements": [
                {"effect": "Allow", "actions": ["sts:AssumeRole"], "resources": [], "principals": [principal]}]},
            "identityPolicies": [{"id": f"{name}-permissions", "kind": "identity", "statements": [
                {"effect": "Allow", "actions": a, "resources": r} for a, r in statements]}]}


def arn(svc_, node_id):
    # the simulator matches resources as arn:aws:<its serviceId>:::<node id>
    return f"arn:aws:{svc_}:::{node_id}"


# infra/modules/compute: borrowbox-dev-eb-instance role (instance profile)
INSTANCE_ROLE = role("borrowbox-dev-eb-instance", "ec2.amazonaws.com", [
    (["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], [arn("s3", "node-s3-photos")]),
    (["sqs:SendMessage", "sqs:GetQueueAttributes"], [arn("sqs", "node-sqs-events")]),
    (["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
     [arn("sqs", "node-sqs-jobs")]),
    (["secretsmanager:GetSecretValue"], [arn("secrets_manager", "node-secrets")]),
    (["logs:CreateLogStream", "logs:PutLogEvents", "cloudwatch:PutMetricData"], [arn("cloudwatch", "node-cw")]),
])
# infra/modules/messaging: Lambda notify role and Scheduler role
LAMBDA_ROLE = role("borrowbox-dev-notify", "lambda.amazonaws.com", [
    (["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
     [arn("sqs", "node-sqs-events")]),
    (["ses:SendEmail"], [arn("ses", "node-ses")]),
    (["logs:CreateLogStream", "logs:PutLogEvents"], [arn("cloudwatch", "node-cw")]),
])
SCHEDULER_ROLE = role("borrowbox-dev-scheduler-role", "scheduler.amazonaws.com", [
    (["sqs:SendMessage"], [arn("sqs", "node-sqs-jobs")]),
])

NET, CMP, DB, STO = ("Networking & Content Delivery", "Compute", "Databases", "Storage")
MSG, SEC, MGT = ("Integration & Messaging", "Security, Identity & Compliance", "Management & Governance")

# ---------------------------------------------------------------- boundaries
boundary("box-region", "region", "Region eu-north-1 (Stockholm)", 330, 20, 1700, 1120, -3)
boundary("box-vpc", "vpc", "VPC borrowbox-dev 10.20.0.0/16", 360, 80, 900, 1030, -2, "10.20.0.0/16")
boundary("box-az-a", "az", "Availability Zone eu-north-1a", 380, 140, 420, 860, -1)
boundary("box-az-b", "az", "Availability Zone eu-north-1b", 820, 140, 420, 860, -1)
for az, x in (("a", 400), ("b", 840)):
    i = 0 if az == "a" else 1
    boundary(f"box-pub-{az}", "public_subnet", f"Public subnet {az.upper()} 10.20.{i}.0/24",
             x, 190, 380, 200, 0, f"10.20.{i}.0/24")
    boundary(f"box-app-{az}", "private_subnet", f"Private app subnet {az.upper()} 10.20.{10 + i}.0/24",
             x, 420, 380, 290, 0, f"10.20.{10 + i}.0/24")
    boundary(f"box-db-{az}", "private_subnet", f"Private DB subnet {az.upper()} 10.20.{20 + i}.0/24 (no internet route)",
             x, 740, 380, 230, 0, f"10.20.{20 + i}.0/24")

# ---------------------------------------------------------------- edge / outside
svc("node-user", "user", "Client / Ingress", "Borrowers / Lenders / Admin (browser)", 40, 380,
    az="Edge / Global", multi_az=False)
svc("node-cf", "cloudfront", NET, "CloudFront (HTTPS, adds secret X-Origin-Verify header)", 170, 380,
    az="Edge / Global", notes="Default *.cloudfront.net certificate; only origin is the ALB")
svc("node-inbox", "user", "Client / Ingress", "Email inboxes (users + ops alerts)", 2100, 330,
    az="Edge / Global", multi_az=False)

# ---------------------------------------------------------------- VPC
svc("node-igw", "internet_gateway", NET, "Internet Gateway", 760, 95)
svc("node-alb", "alb", NET, "Application Load Balancer (SG: CloudFront prefix list only)", 430, 250,
    subnet="public", replicas=2)
if NAT_PER_AZ:  # one NAT per AZ: each AZ keeps its own egress if the other AZ fails
    svc("node-nat-a", "nat_gateway", NET, "NAT Gateway A (egress for AZ-A)", 620, 300,
        az="AZ-A", subnet="public", multi_az=False)
    svc("node-nat-b", "nat_gateway", NET, "NAT Gateway B (egress for AZ-B)", 1060, 300,
        az="AZ-B", subnet="public", multi_az=False)
else:  # what is deployed today (infra/modules/network: single aws_nat_gateway)
    svc("node-nat-a", "nat_gateway", NET, "NAT Gateway (single, cost trade-off: SPOF for egress)", 620, 300,
        az="AZ-A", subnet="public", multi_az=False)
svc("node-ec2-a", "ec2", CMP, "EB instance A (t3.micro, Node 22: API + React + outbox relay + jobs consumer)",
    440, 470, az="AZ-A", subnet="private", multi_az=False, iamRole=INSTANCE_ROLE)
svc("node-ec2-b", "ec2", CMP, "EB instance B (t3.micro, Node 22: API + React + outbox relay + jobs consumer)",
    880, 470, az="AZ-B", subnet="private", multi_az=False, iamRole=INSTANCE_ROLE)
svc("node-asg", "ec2_auto_scaling", CMP, "Auto Scaling group (min 2 / max 4, rolling + additional batch)",
    640, 610, subnet="private", autoScalingEnabled=True, minReplicas=2, maxReplicas=4)
# az "Multi-AZ": one logical DB endpoint. RDS fails over to the standby on an AZ
# outage (DNS CNAME flip), so the primary must not be pinned to AZ-A in the model.
svc("node-rds-a", "rds", DB, "RDS PostgreSQL 17 Multi-AZ (primary now in 1a; db.t4g.micro, encrypted, TLS forced)",
    440, 800, subnet="private")
svc("node-rds-b", "rds", DB, "RDS standby (Multi-AZ synchronous replica)", 880, 800,
    az="AZ-B", subnet="private")
svc("node-s3ep", "s3_gateway_endpoint", NET, "S3 Gateway endpoint (free, private route to S3)", 740, 1030,
    subnet="private")

# ---------------------------------------------------------------- regional services
svc("node-secrets", "secrets_manager", SEC, "Secrets Manager (db-credentials + app secret: JWT key, origin token)", 1310, 110)
svc("node-ssm", "systems_manager", MGT, "SSM Session Manager (no SSH, admin bootstrap)", 1520, 110)

svc("node-sqs-events", "sqs", MSG, "SQS FIFO events.fifo (outbox events, ordered per loan)", 1310, 300)
svc("node-sqs-events-dlq", "sqs_dlq", MSG, "events-dlq.fifo", 1310, 440)
svc("node-lambda", "lambda", CMP, "Lambda notify (email renderer)", 1520, 300, iamRole=LAMBDA_ROLE)
svc("node-ses", "ses", "Business Applications", "Amazon SES (transactional email)", 1730, 300)

svc("node-scheduler", "eventbridge_scheduler", MSG, "EventBridge Scheduler (every 15 min, Asia/Thimphu)", 1310, 600, iamRole=SCHEDULER_ROLE)
svc("node-sqs-jobs", "sqs", MSG, "SQS jobs queue (reminders, overdue, expiry)", 1520, 600)
svc("node-sqs-jobs-dlq", "sqs_dlq", MSG, "jobs-dlq", 1730, 600)

svc("node-s3-photos", "s3", STO, "S3 photos bucket (private, presigned URLs, SSE)", 1310, 800)

svc("node-cw", "cloudwatch", MGT, "CloudWatch (logs, dashboard, alarms, VPC flow logs)", 1310, 980)
svc("node-sns", "sns", MSG, "SNS alerts topic (email subscription -> ops inbox)", 1520, 980)
svc("node-budgets", "budgets", "Cloud Financial Management", "AWS Budgets (monthly cost alert)", 1730, 980)

# ---------------------------------------------------------------- request path (numbered)
edge("node-user", "node-cf", "HTTPS", step=1, timeout=10000, action="GET / and /api/*")
edge("node-cf", "node-igw", "HTTPS", step=2, timeout=10000)
edge("node-igw", "node-alb", "HTTP", step=3, timeout=10000, action="origin request (header checked)")
for az in ("a", "b"):
    edge("node-alb", f"node-ec2-{az}", "HTTP", step=4, timeout=10000, action="forward :80 (health /health/ready)")
    edge(f"node-ec2-{az}", "node-rds-a", "SQL", step=5, timeout=5000, action="Prisma (TLS, port 5432)")
edge("node-rds-a", "node-rds-b", "Replication", critical=False, timeout=1000)

# outbound via NAT (Secrets Manager, SQS, SES API, SSM)
for az in ("a", "b"):
    # async, not dependency: /health/ready only checks the DB (apps/api/src/core/http/health.routes.ts),
    # so a NAT outage delays background work (outbox relay, logs) but does not fail ALB targets.
    nat = f"node-nat-{az}" if NAT_PER_AZ else "node-nat-a"
    edge(f"node-ec2-{az}", nat, "HTTPS", "asynchronous", critical=False, action="AWS APIs (egress only)",
         relationship="async")
for nat in (("node-nat-a", "node-nat-b") if NAT_PER_AZ else ("node-nat-a",)):
    edge(nat, "node-igw", "HTTPS", "asynchronous", critical=False, relationship="async")
for az in ("a", "b"):  # request link (simulator does not execute "dependency" calls)
    edge(f"node-ec2-{az}", "node-secrets", "HTTPS", critical=False, timeout=3000,
         action="secretsmanager:GetSecretValue (at boot)")

# photos
edge("node-user", "node-s3-photos", "Object access", critical=False, timeout=10000, action="presigned PUT / GET",
     relationship="dependency")
for az in ("a", "b"):
    edge(f"node-ec2-{az}", "node-s3ep", "Object access", critical=False, action="s3:HeadObject / DeleteObject")
edge("node-s3ep", "node-s3-photos", "Object access", critical=False)

# outbox -> email
edge("node-ec2-a", "node-sqs-events", "Message", "asynchronous", critical=False,
     action="outbox relay sqs:SendMessage", relationship="async")
edge("node-sqs-events", "node-lambda", "Message", "asynchronous", critical=False, action="event source mapping")
edge("node-lambda", "node-ses", "HTTPS", "asynchronous", critical=False, action="ses:SendEmail")
edge("node-ses", "node-inbox", "HTTPS", "asynchronous", critical=False, action="email notification")
edge("node-sqs-events", "node-sqs-events-dlq", "Message", "asynchronous", critical=False,
     action="redrive after maxReceiveCount")

# scheduled jobs
edge("node-scheduler", "node-sqs-jobs", "Message", "asynchronous", critical=False, action="sqs:SendMessage")
for az in ("a", "b"):  # every instance runs the jobs consumer; SQS gives each message to one of them
    edge("node-sqs-jobs", f"node-ec2-{az}", "Message", "asynchronous", critical=False,
         action="jobs consumer ReceiveMessage (one instance wins)")
edge("node-sqs-jobs", "node-sqs-jobs-dlq", "Message", "asynchronous", critical=False, action="redrive")

# monitoring
edge("node-ec2-a", "node-cw", "HTTPS", "asynchronous", critical=False, action="logs + metrics",
     relationship="async")
edge("node-cw", "node-sns", "Event", "event", critical=False, action="alarm state change")
# SNS -> email subscriber is not a modeled interaction in the simulator; shown in the SNS label instead.
edge("node-budgets", "node-sns", "Event", "event", critical=False, action="budget threshold")

# ---------------------------------------------------------------- developer workflow (below the region)
# Same style as the course reference (code-pipeline.json): a left-to-right spine of pipeline stages,
# side branches for what each stage uses, every link an asynchronous "Event" with relationship
# "manages", and one link into the running app (Elastic Beanstalk -> Auto Scaling group).
# Source of truth: .github/workflows/deploy.yml, infra/modules/cicd, infra/scripts/build-eb-bundle.sh.
Y = 1420                 # spine
UP, DOWN = Y - 190, Y + 190
EXT = "Third-Party & External"


def wf(id_, service, category, label, x, y, **extra):
    svc(id_, service, category, label, x, y, az="Edge / Global", multi_az=False, **extra)


def flow(src, dst):
    edge(src, dst, "Event", "asynchronous", critical=False, timeout=1000, relationship="manages")


wf("wf-dev", "developer", EXT, "Developer (feature branch -> pull request -> merge to main)", 40, Y,
   customConfig={"branch": "main"})
wf("wf-repo", "github", EXT, "GitHub repo DSO303_Finals (main = release branch)", 260, Y,
   customConfig={"branch": "main"})
wf("wf-actions", "github", EXT, "GitHub Actions deploy.yml (PR: test only; push to main: test + deploy; one deploy at a time)", 480, Y)
wf("wf-test", "github", EXT, "job test: npm ci -> prisma generate -> typecheck -> Vitest + supertest", 700, Y)
wf("wf-pg", "docker_hub", EXT, "postgres:17-alpine service container (throwaway test DB)", 700, DOWN)
wf("wf-build", "github", EXT, "job deploy: build EB bundle (API + React build, version = sha-run-attempt)", 920, Y)
wf("wf-oidc", "iam", SEC, "IAM OIDC: GitHub token -> deploy role (main only, 1 h, no stored keys)", 920, UP)
wf("wf-artifacts", "s3", STO, "S3 artifacts: bundles/borrowbox-<version>.zip", 920, DOWN)
wf("wf-eb", "elastic_beanstalk", CMP, "Elastic Beanstalk: new app version + UpdateEnvironment (rolling with additional batch)", 1140, Y)
wf("wf-cfn", "cloudformation", MGT, "CloudFormation stack awseb-* (applied by EB)", 1140, UP)
wf("wf-trail", "cloudtrail", MGT, "CloudTrail: who deployed what, when", 1140, DOWN)
wf("wf-health", "cloudwatch", MGT, "EB enhanced health: failed batch -> rollback; job fails if live version != new", 1360, UP)
wf("wf-smoke", "github", EXT, "smoke test: GET /health/ready via CloudFront must return 200", 1360, Y)
wf("wf-ops", "developer", EXT, "Operator: terraform plan -> review -> apply (tf.sh, IAM user, never root)", 40, DOWN + 190)
wf("wf-tfstate", "s3", STO, "Terraform state in S3 (encrypted, S3-native lockfile)", 260, DOWN + 190)

flow("wf-dev", "wf-repo")          # git push / open PR
flow("wf-repo", "wf-actions")      # on: push, pull_request
flow("wf-actions", "wf-test")
flow("wf-test", "wf-pg")
flow("wf-test", "wf-build")        # needs: test (main only)
flow("wf-build", "wf-oidc")        # AssumeRoleWithWebIdentity
flow("wf-build", "wf-artifacts")   # upload bundle
flow("wf-artifacts", "wf-eb")      # source bundle of the application version
flow("wf-build", "wf-eb")          # create-application-version + update-environment
flow("wf-eb", "wf-cfn")
flow("wf-eb", "node-asg")          # rolling deploy onto the running instances (link into the main architecture)
flow("node-alb", "wf-health")      # target health feeds EB health
flow("wf-health", "wf-eb")         # unhealthy batch -> rollback
flow("wf-eb", "wf-smoke")          # after Ready + version check
flow("wf-actions", "wf-trail")
flow("wf-eb", "wf-trail")
flow("wf-ops", "wf-tfstate")
flow("wf-ops", "wf-oidc")          # Terraform owns the OIDC role (and everything above)

for az in ("a", "b"):
    edge("node-asg", f"node-ec2-{az}", "HTTPS", "asynchronous", critical=False,
         relationship="manages", annotation=True)
for az in ("a", "b"):  # SSM agent runs on every instance
    edge("node-ssm", f"node-ec2-{az}", "HTTPS", "asynchronous", critical=False, relationship="manages",
         annotation=True, action="Session Manager")

doc = {
    "format": "aws-architecture-lab",
    "version": 2,
    "applicationRelease": None,
    "savedAt": datetime.now(timezone.utc).isoformat(),
    "state": {
        "draftName": "BorrowBox - AWS deployment (eu-north-1, dev)",
        "nodes": nodes,
        "edges": edges,
        "scenario": {"id": "default-scenario", "name": "Borrower requests an item",
                     "method": "POST", "path": "/api/loans", "startNodeId": "node-user",
                     "trafficLevel": "normal"},
        "simulationResult": None,
        "activeFailures": [],
        "activeLabReference": None,
        "activeChallengeId": None,
        "challengeResult": None,
        "appMode": "design",
        "selectedNodeId": None,
        "selectedEdgeId": None,
        "activeStepIndex": None,
        "playbackSpeed": 1,
        "highlightTaskFlow": True,
        "showNaclSideColumn": False,
        "viewport": {"x": 20, "y": 10, "zoom": 0.42},
    },
}

ids = {n["id"] for n in nodes}
assert all(e["source"] in ids and e["target"] in ids for e in edges), "dangling edge"
assert len({e["id"] for e in edges}) == len(edges), "duplicate edge id"
out = Path(__file__).with_name("borrowbox-aws-architecture-nat-per-az.json" if NAT_PER_AZ else "borrowbox-aws-architecture.json")
out.write_text(json.dumps(doc, indent=2) + "\n")
print(f"wrote {out} ({len(nodes)} nodes, {len(edges)} edges)")
