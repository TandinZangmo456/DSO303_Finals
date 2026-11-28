# Remote state bucket for all BorrowBox Terraform roots.
#
# Why each setting:
#  - account id + region in the name: bucket names are global; this makes it
#    unique and self-describing without random suffixes.
#  - versioning: every state write is a new object version, so a corrupted or
#    accidentally overwritten state can be rolled back.
#  - SSE-S3 encryption: state can contain resource attributes (IPs, ARNs,
#    endpoints); encrypted at rest at no extra cost.
#  - Block Public Access + BucketOwnerEnforced: state must never be public and
#    ACLs are disabled entirely (access only via IAM/bucket policy).
#  - TLS-only policy: rejects any request not made over HTTPS.
#  - Locking: Terraform >= 1.10 locks with a conditional-write ".tflock" object
#    in this same bucket (backend option use_lockfile = true), so no DynamoDB
#    table is needed.

data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.project}-tfstate-${data.aws_caller_identity.current.account_id}-${var.region}"
}

resource "aws_s3_bucket" "state" {
  bucket = local.bucket_name

  # Protects against an accidental `terraform destroy` of the bootstrap root
  # while environment state still lives here. Remove deliberately at teardown.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# Old state versions are only useful for recovery for a while; expire them
# after 90 days so the bucket doesn't grow forever.
resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    id     = "expire-old-state-versions"
    status = "Enabled"
    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

data "aws_iam_policy_document" "state" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.state.arn,
      "${aws_s3_bucket.state.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state.json

  # The public access block must exist first or S3 may evaluate the policy
  # before public access is blocked.
  depends_on = [aws_s3_bucket_public_access_block.state]
}
