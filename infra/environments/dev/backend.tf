# Remote state in the bucket created by infra/bootstrap.
#  - encrypt: state object encrypted at rest (SSE-S3).
#  - use_lockfile: S3-native locking (Terraform >= 1.10). Terraform writes
#    "<key>.tflock" with a conditional PUT; a second concurrent plan/apply
#    fails to acquire it instead of corrupting state. No DynamoDB table.
# Credentials come from the environment (see infra/scripts/tf.sh), so the
# same config works locally and in CI.
terraform {
  backend "s3" {
    bucket       = "borrowbox-tfstate-589045388436-eu-north-1"
    key          = "borrowbox/dev/terraform.tfstate"
    region       = "eu-north-1"
    encrypt      = true
    use_lockfile = true
  }
}
