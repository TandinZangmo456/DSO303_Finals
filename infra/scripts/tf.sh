#!/usr/bin/env bash
# Runs terraform with short-lived credentials from an AWS CLI profile.
#
# Why: `aws login` (console-based CLI sign-in) stores credentials in a format
# the AWS provider understands but Terraform's built-in S3 *backend* does not
# yet. Exporting them as standard AWS_* environment variables works for both,
# and for any other profile type (SSO, assume-role, access keys).
#
# Credentials are only placed in this process's environment, never on disk.
#
# Usage (from an environment directory, e.g. infra/environments/dev):
#   ../../scripts/tf.sh init
#   ../../scripts/tf.sh plan -out=dev.tfplan
#   AWS_TF_PROFILE=other ../../scripts/tf.sh plan
set -euo pipefail

profile="${AWS_TF_PROFILE:-Rabten}"
export AWS_REGION="${AWS_REGION:-eu-north-1}"

# Refuse root credentials outright.
arn="$(aws sts get-caller-identity --profile "$profile" --query Arn --output text)"
if [[ "$arn" == *":root" ]]; then
  echo "Refusing to run Terraform with root credentials ($profile). Use an IAM user/role." >&2
  exit 1
fi

# `aws login` sessions are short (~15 min) but auto-refresh. Exporting them
# once as static env vars would break a 30-minute apply. Instead point the SDK
# at a throwaway config whose profile uses credential_process: the provider
# AND the S3 backend re-run it whenever the credentials near expiry.
real_config="${AWS_CONFIG_FILE:-$HOME/.aws/config}"
tmp_config="$(mktemp)"
trap 'rm -f "$tmp_config"' EXIT
cat > "$tmp_config" <<CFG
[profile terraform-refreshing]
region = $AWS_REGION
credential_process = env AWS_CONFIG_FILE=$real_config aws configure export-credentials --profile $profile --format process
CFG
export AWS_CONFIG_FILE="$tmp_config"
export AWS_PROFILE=terraform-refreshing
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
export CHECKPOINT_DISABLE=1
export TF_PLUGIN_CACHE_DIR="${TF_PLUGIN_CACHE_DIR:-$HOME/.terraform.d/plugin-cache}"
mkdir -p "$TF_PLUGIN_CACHE_DIR"

terraform "$@"   # not exec: the EXIT trap must remove the temp config
