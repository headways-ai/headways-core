output "network_self_link" {
  description = "Self link of the Core VPC"
  value       = google_compute_network.this.self_link
}

output "subnetwork_self_link" {
  description = "Self link of the primary subnetwork"
  value       = google_compute_subnetwork.primary.self_link
}

output "subnetwork_name" {
  description = "Name of the primary subnetwork"
  value       = google_compute_subnetwork.primary.name
}

output "pods_secondary_range_name" {
  description = "Secondary range name for pod IPs"
  value       = var.pods_secondary_range == null ? null : var.pods_secondary_range.name
}

output "services_secondary_range_name" {
  description = "Secondary range name for services"
  value       = var.services_secondary_range == null ? null : var.services_secondary_range.name
}

output "private_service_access_range_name" {
  description = "Name of the reserved range for Private Service Access"
  value       = try(google_compute_global_address.private_service_access[0].name, null)
}

output "private_service_access_connection" {
  description = "Private Service Access connection name"
  value       = try(google_service_networking_connection.private_service_access[0].service, null)
}

output "nat_ip" {
  description = "Static external IP used by Cloud NAT"
  value       = try(google_compute_address.nat[0].address, null)
}
