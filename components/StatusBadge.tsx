"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { useLanguage } from "@/lib/i18n/context";

export function StatusBadge({ status }: { status: string }) {
  const { t } = useLanguage();
  const label = t.statuses[status as keyof typeof t.statuses] ?? status;

  let variant: "default" | "success" | "warning" | "danger" | "neutral" | "info" = "neutral";
  if (["PAID", "ACTIVE", "COMPLETED", "PROCESSED", "COMMITTED", "VALID"].includes(status)) {
    variant = status === "COMPLETED" ? "info" : "success";
  } else if (["PARTIALLY_PAID", "NEEDS_REVIEW", "DUPLICATE", "PRECLOSED", "AWAITING_CONFIRMATION", "PREVIEW_READY"].includes(status)) {
    variant = "warning";
  } else if (["MISSED", "INVALID", "FAILED", "REJECTED", "REVERSED"].includes(status)) {
    variant = "danger";
  } else if (["PENDING", "ARCHIVED", "CANCELLED"].includes(status)) {
    variant = "neutral";
  }

  return <Badge variant={variant}>{label}</Badge>;
}
