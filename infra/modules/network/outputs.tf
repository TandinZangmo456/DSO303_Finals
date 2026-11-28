output "vpc_id" {
  description = "VPC ID."
  value       = aws_vpc.this.id
}

output "public_subnet_ids" {
  description = "Public subnets (ALB, NAT)."
  value       = aws_subnet.public[*].id
}

output "app_subnet_ids" {
  description = "Private app subnets (EB instances)."
  value       = aws_subnet.app[*].id
}

output "db_subnet_ids" {
  description = "Private DB subnets (RDS)."
  value       = aws_subnet.db[*].id
}

output "alb_security_group_id" {
  description = "Security group for the EB-managed ALB."
  value       = aws_security_group.alb.id
}

output "app_security_group_id" {
  description = "Security group for EB instances."
  value       = aws_security_group.app.id
}

output "db_security_group_id" {
  description = "Security group for RDS."
  value       = aws_security_group.db.id
}

output "nat_public_ip" {
  description = "Public IP all outbound instance traffic leaves from."
  value       = aws_eip.nat.public_ip
}
