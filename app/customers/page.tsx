"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY, getTodayIST } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import type { Customer } from "@/types/database";
import { Search, UserPlus, AlertCircle } from "lucide-react";

interface CustomerWithLoans extends Customer {
  loans?: Array<{
    id: string;
    loan_code: string;
    status: string;
    remaining_contractual_repayment: number;
  }>;
}

function CustomersInner() {
  const { lang, t } = useLanguage();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";

  const [q, setQ] = useState(initialQ);
  const [statusFilter, setStatusFilter] = useState("ACTIVE");
  const [customers, setCustomers] = useState<CustomerWithLoans[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [fullName, setFullName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [address, setAddress] = useState("");
  const [registrationDate, setRegistrationDate] = useState(getTodayIST());
  const [referenceId, setReferenceId] = useState("");
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/customers?q=${encodeURIComponent(q)}&status=${encodeURIComponent(statusFilter)}`
      );
      if (res.ok) {
        const data = await res.json();
        setCustomers(data.customers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: fullName,
        mobile_number: mobileNumber,
        address,
        registration_date: registrationDate,
        reference_id: referenceId || null,
        notes: notes || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({
      type: "ok",
      text:
        lang === "mr"
          ? `ग्राहक नोंदणी पूर्ण: ${data.customer.customer_code} (${data.customer.full_name})`
          : `Customer registered: ${data.customer.customer_code} (${data.customer.full_name})`,
    });
    setFullName("");
    setMobileNumber("");
    setAddress("");
    setReferenceId("");
    setNotes("");
    setShowCreate(false);
    loadCustomers();
  };

  const handleArchiveToggle = async (customer: CustomerWithLoans) => {
    const nextStatus = customer.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE";
    const res = await fetch(`/api/customers/${customer.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      loadCustomers();
    }
  };

  const multipleMatches = q.trim().length > 0 && customers.length > 1;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{t.customers.title}</h1>
            <p className="text-sm text-slate-500">{t.customers.subtitle}</p>
          </div>
          <Button onClick={() => setShowCreate(!showCreate)} className="gap-1.5">
            <UserPlus className="h-4 w-4" />
            {t.customers.addNew}
          </Button>
        </div>

        <div className="rounded-md border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-900">
          {t.customers.disambiguationNotice}
        </div>

        {feedback && (
          <div
            className={`rounded-md border px-4 py-2.5 text-sm ${
              feedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {showCreate && (
          <Card>
            <CardHeader>
              <CardTitle>{t.customers.addNew}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.fullName} *</label>
                  <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.mobileNumber} *</label>
                  <Input required value={mobileNumber} onChange={(e) => setMobileNumber(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.address} *</label>
                  <Input required value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.registrationDate}</label>
                  <Input
                    type="date"
                    value={registrationDate}
                    onChange={(e) => setRegistrationDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.customers.referenceId}</label>
                  <Input value={referenceId} onChange={(e) => setReferenceId(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">{t.common.notes}</label>
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[38px]" />
                </div>
                <div className="flex gap-2 md:col-span-2">
                  <Button type="submit">{t.common.save}</Button>
                  <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                    {t.common.cancel}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Search & Filter */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`${t.common.search}: ${t.customers.fullName}, ${t.customers.mobileNumber}, CUST-0001`}
              className="pl-9"
            />
          </div>
          <div className="flex gap-1.5">
            {["ACTIVE", "ARCHIVED", "ALL"].map((s) => (
              <Button
                key={s}
                size="sm"
                variant={statusFilter === s ? "default" : "outline"}
                onClick={() => setStatusFilter(s)}
              >
                {s === "ALL" ? (lang === "mr" ? "सर्व" : "All") : t.statuses[s as keyof typeof t.statuses]}
              </Button>
            ))}
          </div>
        </div>

        {multipleMatches && (
          <div className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{t.customers.duplicateMatchWarning}</span>
          </div>
        )}

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">{t.customers.customerId}</th>
                  <th className="px-4 py-3">{t.customers.fullName}</th>
                  <th className="px-4 py-3">{t.customers.mobileNumber}</th>
                  <th className="px-4 py-3">{t.customers.address}</th>
                  <th className="px-4 py-3">{t.customers.registrationDate}</th>
                  <th className="px-4 py-3">{t.loans.title}</th>
                  <th className="px-4 py-3">{t.common.status}</th>
                  <th className="px-4 py-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : customers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                      {t.common.noData}
                    </td>
                  </tr>
                ) : (
                  customers.map((c) => {
                    const activeLoan = (c.loans ?? []).find((l) => l.status === "ACTIVE");
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-primary">
                          {c.customer_code}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">{c.full_name}</td>
                        <td className="px-4 py-3 font-mono text-xs">{c.mobile_number}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">{c.address}</td>
                        <td className="px-4 py-3 text-xs">{formatDateDDMMYYYY(c.registration_date)}</td>
                        <td className="px-4 py-3 text-xs">
                          {activeLoan ? (
                            <Link
                              href={`/loans/${activeLoan.id}/ledger`}
                              className="font-semibold text-emerald-700 hover:underline"
                            >
                              {activeLoan.loan_code} ({formatINR(activeLoan.remaining_contractual_repayment)})
                            </Link>
                          ) : (
                            <span className="text-slate-400">
                              {(c.loans ?? []).length > 0
                                ? `${c.loans?.length} ${lang === "mr" ? "जुनी कर्जे" : "past"}`
                                : "-"}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={c.status} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            <Link href={`/customers/${c.id}`}>
                              <Button size="sm" variant="outline">
                                {t.common.viewProfile}
                              </Button>
                            </Link>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleArchiveToggle(c)}
                            >
                              {c.status === "ACTIVE" ? t.common.archive : t.common.restore}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm">Loading...</div>}>
      <CustomersInner />
    </Suspense>
  );
}
