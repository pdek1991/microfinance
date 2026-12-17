"use client";

import React from "react";
import { Badge } from "@/components/ui/badge";
import { useLanguage } from "@/lib/i18n/context";

export function StatusBadge({ status }: { status: string }) {
  const { t } = useLanguage();
  const label = t.statuses[status as keyof typeof t.statuses] ?? status;

  let variant: "default" | "success" | "warning" | "danger" | "neutral" | "info" = "neutral";
  if (["PAID", "ACTIVE", "COMPLETED", "COMMITTED", "APPROVED", "SENT", "FULL_RECOVERY", "FULL_COMPLETION"].includes(status)) {
    variant = ["COMPLETED", "FULL_RECOVERY", "FULL_COMPLETION"].includes(status) ? "info" : "success";
  } else if (["PARTIALLY_PAID", "PRECLOSED", "PRECLOSURE", "SKIPPED", "TENURE_COMPLETED"].includes(status)) {
    variant = "warning";
  } else if (["MISSED", "REVERSED", "FAILED"].includes(status)) {
    variant = "danger";
  } else if (["PENDING", "ARCHIVED", "CANCELLED"].includes(status)) {
    variant = "neutral";
  }

  return <Badge variant={variant}>{label}</Badge>;
}
