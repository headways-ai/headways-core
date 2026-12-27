resource "google_compute_network" "this" {
  project                 = var.project_id
  name                    = var.name
  description             = var.description
  auto_create_subnetworks = false
  routing_mode            = var.routing_mode
}

resource "google_compute_subnetwork" "primary" {
  project                  = var.project_id
  name                     = var.subnet_name
  ip_cidr_range            = var.subnet_cidr_range
  region                   = var.region
  network                  = google_compute_network.this.id
  private_ip_google_access = true

  dynamic "secondary_ip_range" {
    for_each = var.pods_secondary_range == null ? [] : [var.pods_secondary_range]
    content {
      range_name    = secondary_ip_range.value.name
      ip_cidr_range = secondary_ip_range.value.cidr
    }
  }

  dynamic "secondary_ip_range" {
    for_each = var.services_secondary_range == null ? [] : [var.services_secondary_range]
    content {
      range_name    = secondary_ip_range.value.name
      ip_cidr_range = secondary_ip_range.value.cidr
    }
  }

  dynamic "log_config" {
    for_each = var.enable_flow_logs ? [1] : []
    content {
      aggregation_interval = var.flow_logs_aggregation_interval
      flow_sampling        = var.flow_logs_sampling
      metadata             = var.flow_logs_metadata
    }
  }
}

resource "google_compute_global_address" "private_service_access" {
  count = var.enable_private_service_access ? 1 : 0

  project       = var.project_id
  name          = var.private_service_access_range_name
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = var.private_service_access_prefix_length
  network       = google_compute_network.this.id
}

resource "google_service_networking_connection" "private_service_access" {
  count = var.enable_private_service_access ? 1 : 0

  network                 = google_compute_network.this.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_service_access[0].name]
}

# Static IP: partners allowlist us by address, and private-node egress changes per node.
resource "google_compute_router" "nat" {
  count = var.enable_cloud_nat ? 1 : 0

  project = var.project_id
  name    = "${var.name}-nat-router"
  region  = var.region
  network = google_compute_network.this.id
}

resource "google_compute_address" "nat" {
  count = var.enable_cloud_nat ? 1 : 0

  project      = var.project_id
  name         = coalesce(var.nat_ip_name, "${var.name}-nat-ip")
  region       = var.region
  address_type = "EXTERNAL"
}

resource "google_compute_router_nat" "this" {
  count = var.enable_cloud_nat ? 1 : 0

  project                            = var.project_id
  name                               = "${var.name}-nat"
  router                             = google_compute_router.nat[0].name
  region                             = var.region
  nat_ip_allocate_option             = "MANUAL_ONLY"
  nat_ips                            = [google_compute_address.nat[0].self_link]
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"

  # Pod egress is masqueraded to the node IP, so the primary range is the source.
  subnetwork {
    name                    = google_compute_subnetwork.primary.id
    source_ip_ranges_to_nat = ["PRIMARY_IP_RANGE"]
  }
}

# 800 beats the 900 deny; 900 beats GKE's k8s-fw-* allows at 1000, so a future
# LoadBalancer on a public CI node cannot reopen it.
resource "google_compute_firewall" "ci_runner_allow" {
  count = var.enable_ci_runner_firewall ? 1 : 0

  project     = var.project_id
  name        = "${var.name}-ci-runner-allow"
  network     = google_compute_network.this.name
  description = "Cluster-internal traffic to public CI runner nodes."
  direction   = "INGRESS"
  priority    = 800

  # Mirrors GKE's own cluster rule (10.0.0.0/8) plus the control-plane range;
  # without it the 900 deny would drop the in-cluster traffic that rule allows.
  source_ranges = ["10.0.0.0/8", "172.16.0.0/12"]
  target_tags   = [var.ci_runner_tag]

  allow {
    protocol = "all"
  }
}

resource "google_compute_firewall" "ci_runner_deny" {
  count = var.enable_ci_runner_firewall ? 1 : 0

  project     = var.project_id
  name        = "${var.name}-ci-runner-deny"
  network     = google_compute_network.this.name
  description = "Deny internet ingress to public CI runner nodes. Outranks GKE k8s-fw-* rules at 1000."
  direction   = "INGRESS"
  priority    = 900

  source_ranges = ["0.0.0.0/0"]
  target_tags   = [var.ci_runner_tag]

  deny {
    protocol = "all"
  }
}
