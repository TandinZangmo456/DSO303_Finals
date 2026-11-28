output "bucket_name" {
  description = "Photos bucket name (app env var S3_BUCKET)."
  value       = aws_s3_bucket.photos.bucket
}

output "bucket_arn" {
  description = "Photos bucket ARN (scopes the instance role's S3 permissions)."
  value       = aws_s3_bucket.photos.arn
}

output "bucket_regional_domain_name" {
  description = "Regional endpoint host; the browser loads presigned URLs from here (CSP img-src)."
  value       = aws_s3_bucket.photos.bucket_regional_domain_name
}
