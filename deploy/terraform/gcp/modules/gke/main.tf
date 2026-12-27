resource "google_container_cluster" "this" {
  project  = var.project_id
  name     = var.cluster_name
  location = var.location

  network    = var.network
  subnetwork = var.subnetwork

  # Dataplane V2 (eBPF, Google-managed Cilium): enables in-kernel NetworkPolicy
  # ENFORCEMENT and FQDN egress policy. Without an enforcement engine, the repo's
  # NetworkPolicies are a silent no-op — this is the gating prerequisite for the
  # agent-workspace sandbox isolation model.
  #
  # WARNING: datapath_provider is ForceNew. Adding, changing, or removing it makes
  # `terraform apply` DESTROY AND RECREATE the cluster and all node pools in one run.
  # This must be applied from an EXTERNAL context (not arc-runner-set) during a
  # maintenance window — see the runbook:
  #   wiki/pages/engineering/agent-workspace/gke-dataplane-v2-recreate.md
  # Do NOT also add a Calico `network_policy {}` block — DPv2 enforces NetworkPolicy
  # natively and the two are mutually exclusive.
  datapath_provider = "ADVANCED_DATAPATH"

  # Pre-launch: allow terraform to recreate. Flip to true before launch.
  deletion_protection = false

  remove_default_node_pool = true
  initial_node_count       = 1

  # Bootstrap node pool: use our node SA (not the compute default), so the
  # caller (terraform CI SA) doesn't need iam.serviceAccountUser on the
  # default Compute Engine SA. The bootstrap pool is removed immediately
  # after cluster creation but its SA must still be impersonatable.
  node_config {
    service_account = var.default_node_service_account
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
  }

  resource_labels = var.labels

  lifecycle {
    # The bootstrap pool is removed at create time, but GKE keeps reporting the
    # live pools' resource labels on the cluster's node_config. Every plan tried
    # to strip them (a no-op that still read as five changes on each apply).
    ignore_changes = [node_config[0].resource_labels]
  }

  release_channel {
    channel = var.release_channel
  }

  ip_allocation_policy {
    cluster_secondary_range_name  = var.pods_secondary_range_name
    services_secondary_range_name = var.services_secondary_range_name
  }

  workload_identity_config {
    workload_pool = var.workload_pool
  }

  dynamic "private_cluster_config" {
    for_each = (var.enable_private_nodes || var.enable_private_endpoint) ? [1] : []
    content {
      enable_private_nodes    = true
      enable_private_endpoint = var.enable_private_endpoint
      master_ipv4_cidr_block  = coalesce(var.master_cidr_block, "172.16.0.0/28")
    }
  }

  logging_config {
    enable_components = ["SYSTEM_COMPONENTS", "WORKLOADS"]
  }

  monitoring_config {
    enable_components = ["SYSTEM_COMPONENTS"]

    managed_prometheus {
      enabled = true
    }
  }

  addons_config {
    http_load_balancing {
      disabled = false
    }

    horizontal_pod_autoscaling {
      disabled = false
    }
  }
}

resource "google_container_node_pool" "this" {
  for_each = { for name, pool in var.node_pools : name => pool if pool.sandbox_type == null }

  project  = var.project_id
  name     = each.key
  location = var.location
  cluster  = google_container_cluster.this.name

  node_locations = each.value.node_locations

  # Per-zone at create time. With pool-wide limits the autoscaler owns placement
  # across zones, so leave it unset and let GKE default it.
  node_count = each.value.total_min_node_count == null ? each.value.min_node_count : null

  # Per-zone and total limits are mutually exclusive in the GKE API; the null
  # side of each pair is what keeps the other pair's fields absent.
  autoscaling {
    min_node_count       = each.value.total_min_node_count == null ? each.value.min_node_count : null
    max_node_count       = each.value.total_max_node_count == null ? each.value.max_node_count : null
    total_min_node_count = each.value.total_min_node_count
    total_max_node_count = each.value.total_max_node_count
    location_policy      = each.value.location_policy
  }

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  lifecycle {
    # The autoscaler routinely flexes node_count above min_node_count. Without
    # this, every `tofu apply` plans to scale the pool back down — and when
    # the affected pool is `ci-runners` (which hosts the ARC runner executing
    # tofu), the resulting node drain kills the runner mid-apply.
    # GKE adds this label based on the pool's provisioning model; removing it
    # forces a node upgrade and can interrupt the runner applying Terraform.
    ignore_changes = [node_count, node_config[0].resource_labels["goog-gke-node-pool-provisioning-model"]]
  }

  dynamic "network_config" {
    for_each = each.value.enable_private_nodes == null ? [] : [each.value.enable_private_nodes]
    content {
      enable_private_nodes = network_config.value
    }
  }

  node_config {
    machine_type    = each.value.machine_type
    disk_size_gb    = each.value.disk_size_gb
    disk_type       = each.value.disk_type
    preemptible     = lookup(each.value, "preemptible", false)
    spot            = lookup(each.value, "spot", false)
    service_account = coalesce(each.value.service_account, "")
    oauth_scopes    = each.value.oauth_scopes
    labels          = each.value.labels
    resource_labels = var.node_resource_labels
    tags            = each.value.tags

    dynamic "taint" {
      for_each = each.value.taints
      content {
        key    = taint.value.key
        value  = taint.value.value
        effect = taint.value.effect
      }
    }

    dynamic "guest_accelerator" {
      for_each = each.value.guest_accelerator != null ? [each.value.guest_accelerator] : []
      content {
        type  = guest_accelerator.value.type
        count = guest_accelerator.value.count
        gpu_driver_installation_config {
          gpu_driver_version = "DEFAULT"
        }
      }
    }
  }
}

# GKE Sandbox (gVisor) pools. sandbox_config lives only in google-beta, so these
# are a separate resource from the GA pools above; existing pools keep their GA
# addresses and never move. GKE adds the sandbox.gke.io/runtime taint server-side
# and REJECTS it being set manually (create fails Error 400), so we must NOT
# declare it — `ignore_changes = [node_config[0].taint]` below absorbs the
# server-managed taint instead of letting every plan show perpetual drift.
resource "google_container_node_pool" "sandboxed" {
  provider = google-beta

  for_each = { for name, pool in var.node_pools : name => pool if pool.sandbox_type != null }

  project  = var.project_id
  name     = each.key
  location = var.location
  cluster  = google_container_cluster.this.name

  node_locations = each.value.node_locations

  # Per-zone at create time. With pool-wide limits the autoscaler owns placement
  # across zones, so leave it unset and let GKE default it.
  node_count = each.value.total_min_node_count == null ? each.value.min_node_count : null

  # Per-zone and total limits are mutually exclusive in the GKE API; the null
  # side of each pair is what keeps the other pair's fields absent.
  autoscaling {
    min_node_count       = each.value.total_min_node_count == null ? each.value.min_node_count : null
    max_node_count       = each.value.total_max_node_count == null ? each.value.max_node_count : null
    total_min_node_count = each.value.total_min_node_count
    total_max_node_count = each.value.total_max_node_count
    location_policy      = each.value.location_policy
  }

  management {
    auto_repair  = true
    auto_upgrade = true
  }

  lifecycle {
    # node_count: the autoscaler flexes it above min; without this every apply
    # plans a spurious scale-down. node_config[0].taint: GKE manages the
    # sandbox.gke.io/runtime taint server-side (and 400s if we set it), so ignore
    # the server-added taint rather than declaring it. GKE also adds its
    # provisioning-model label; changing it forces a node upgrade.
    ignore_changes = [
      node_count,
      node_config[0].taint,
      node_config[0].resource_labels["goog-gke-node-pool-provisioning-model"],
    ]
  }

  dynamic "network_config" {
    for_each = each.value.enable_private_nodes == null ? [] : [each.value.enable_private_nodes]
    content {
      enable_private_nodes = network_config.value
    }
  }

  node_config {
    machine_type    = each.value.machine_type
    disk_size_gb    = each.value.disk_size_gb
    disk_type       = each.value.disk_type
    image_type      = "COS_CONTAINERD"
    preemptible     = lookup(each.value, "preemptible", false)
    spot            = lookup(each.value, "spot", false)
    service_account = coalesce(each.value.service_account, "")
    oauth_scopes    = each.value.oauth_scopes
    labels          = each.value.labels
    resource_labels = var.node_resource_labels
    tags            = each.value.tags

    # Untrusted agent code runs here, so harden past the GA pools: GKE_METADATA
    # keeps the raw node-SA token off the metadata endpoint, and Secure Boot
    # protects the host kernel that gVisor's isolation guarantees rest on.
    workload_metadata_config {
      mode = "GKE_METADATA"
    }

    shielded_instance_config {
      enable_secure_boot          = true
      enable_integrity_monitoring = true
    }

    sandbox_config {
      sandbox_type = each.value.sandbox_type
    }

    # Only caller-declared taints. GKE adds the sandbox.gke.io/runtime taint
    # itself — declaring it here fails create with Error 400; the lifecycle
    # ignore_changes above absorbs the server-managed taint.
    dynamic "taint" {
      for_each = each.value.taints
      content {
        key    = taint.value.key
        value  = taint.value.value
        effect = taint.value.effect
      }
    }

    dynamic "guest_accelerator" {
      for_each = each.value.guest_accelerator != null ? [each.value.guest_accelerator] : []
      content {
        type  = guest_accelerator.value.type
        count = guest_accelerator.value.count
        gpu_driver_installation_config {
          gpu_driver_version = "DEFAULT"
        }
      }
    }
  }
}

# Flipping the cluster default or leaving an override null silently changes a
# pool's internet exposure.
resource "terraform_data" "node_pool_privacy" {
  input = {
    for name, pool in var.node_pools : name => pool.enable_private_nodes != null ? pool.enable_private_nodes : var.enable_private_nodes
  }

  lifecycle {
    precondition {
      condition = !var.enforce_public_pool_tag || alltrue([
        for name, pool in var.node_pools :
        (pool.enable_private_nodes != null ? pool.enable_private_nodes : var.enable_private_nodes) != contains(pool.tags, var.ci_runner_tag)
      ])
      error_message = "Node pool privacy/tag mismatch: every effectively public pool must carry the \"${var.ci_runner_tag}\" tag, and every pool carrying it must be public. Set enable_private_nodes explicitly per pool; null inherits the cluster default."
    }
  }
}
