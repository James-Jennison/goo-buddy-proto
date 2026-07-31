export type SourceAuthorizationPhase =
  | "absent"
  | "draft"
  | "pending_confirmation"
  | "authorized"
  | "enabled"
  | "disabled"
  | "revoked"
  | "invalid"
  | "quarantined";

export type SourceApprovalStatus =
  | "unapproved"
  | "pending"
  | "approved"
  | "revoked"
  | "invalid"
  | "quarantined";

export interface SdcpSourceEndpointComponentsV1 {
  readonly scheme: "ws";
  readonly ipv4Address: string;
  readonly port: 3030;
  readonly path: "/websocket";
}

export interface SdcpSourceConfigurationV1 {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly localPrinterId: string;
  readonly displayLabel: string;
  readonly driverId: "elegoo.sdcp-v3";
  readonly endpoint: SdcpSourceEndpointComponentsV1;
  readonly readOnly: true;
}

export type SourceConfigurationRejectionReason =
  | "configuration_not_an_object"
  | "unknown_configuration_field"
  | "forbidden_configuration_field"
  | "multiple_printers_forbidden"
  | "invalid_schema_version"
  | "invalid_revision"
  | "invalid_local_printer_id"
  | "invalid_display_label"
  | "invalid_driver"
  | "endpoint_not_an_object"
  | "unknown_endpoint_field"
  | "invalid_scheme"
  | "malformed_ipv4_address"
  | "ipv4_mapped_address_forbidden"
  | "unspecified_address_forbidden"
  | "loopback_address_forbidden"
  | "link_local_address_forbidden"
  | "multicast_address_forbidden"
  | "broadcast_address_forbidden"
  | "documentation_address_forbidden"
  | "reserved_address_forbidden"
  | "public_address_forbidden"
  | "invalid_port"
  | "invalid_path"
  | "read_only_required";

export type SourceAuthorizationRejectionReason =
  | SourceConfigurationRejectionReason
  | "illegal_transition"
  | "stale_revision"
  | "invalid_confirmation_id"
  | "invalid_confirmation_timestamp"
  | "invalid_confirmation_window"
  | "unknown_confirmation_field"
  | "confirmation_id_replayed"
  | "cross_printer_confirmation"
  | "confirmation_id_mismatch"
  | "authorization_digest_mismatch"
  | "confirmation_before_request"
  | "confirmation_expired"
  | "approval_integrity_failure"
  | "invalid_quarantine_reason";

export type SourceQuarantineReason =
  | "configuration_integrity_failure"
  | "endpoint_policy_failure";

export interface SourceAuthorizationRejection {
  readonly reason: SourceAuthorizationRejectionReason;
}

export interface SourceAuthorization {
  readonly kind: "source-authorization";
}

export interface SourceAuthorizationTransition {
  readonly authorization: SourceAuthorization;
  readonly disposition: "accepted" | "rejected";
  readonly rejection?: SourceAuthorizationRejection;
}

export interface SourceAuthorizationView {
  readonly phase: SourceAuthorizationPhase;
  readonly configured: boolean;
  readonly approvalStatus: SourceApprovalStatus;
  readonly localPrinterId?: string;
  readonly displayLabel?: string;
  readonly driverId?: "elegoo.sdcp-v3";
  readonly configurationRevision?: number;
  readonly readOnly?: true;
  readonly rejectionReason?: SourceAuthorizationRejectionReason;
  readonly quarantineReason?: SourceQuarantineReason;
}

export interface SourceConfirmationRequest {
  readonly confirmationId: string;
  readonly requestedAt: string;
  readonly expiresAt: string;
}

export interface SourceConfirmationInput {
  readonly localPrinterId: string;
  readonly configurationRevision: number;
  readonly confirmationId: string;
  readonly authorizationDigest: string;
  readonly confirmedAt: string;
}

export interface RedactedSdcpEndpointDisplay {
  readonly scheme: "ws";
  readonly addressHint: string;
  readonly port: 3030;
  readonly path: "/websocket";
}

export interface SdcpOwnerConfirmationPreview {
  readonly previewVersion: 1;
  readonly localPrinterId: string;
  readonly displayLabel: string;
  readonly driverId: "elegoo.sdcp-v3";
  readonly configurationRevision: number;
  readonly readOnly: true;
  readonly endpoint: RedactedSdcpEndpointDisplay;
  readonly confirmationId: string;
  readonly requestedAt: string;
  readonly expiresAt: string;
  readonly authorizationDigest: string;
}

export interface DurableSourceAuthorizationEvidenceV1 {
  readonly evidenceVersion: 1;
  readonly localPrinterId: string;
  readonly configurationRevision: number;
  readonly authorizationDigest: string;
}

export type SourceBootIneligibilityReason =
  | "lifecycle_not_enabled"
  | "durable_evidence_missing"
  | "durable_evidence_mismatch"
  | "approval_integrity_failure";

export type SourceBootEligibilityDecision =
  | {
      readonly eligible: true;
      readonly phase: "enabled";
    }
  | {
      readonly eligible: false;
      readonly phase: SourceAuthorizationPhase;
      readonly reason: SourceBootIneligibilityReason;
    };
