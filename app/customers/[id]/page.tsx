"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { useAuth } from "@/components/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDateDDMMYYYY } from "@/lib/calculations/date";
import { formatINR } from "@/lib/calculations/money";
import { getLoanDisbursedDate } from "@/lib/calculations/user-edit-preview";
import { UserManagementDialog, type UserDialogTab } from "@/components/UserManagementDialog";
import type { Customer, Loan } from "@/types/database";
import { AlertTriangle, BookOpen, Lock, Pencil, PlusCircle, Trash2 } from "lucide-react";

export default function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { lang, t } = useLanguage();
  const { profile } = useAuth();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [canDelete, setCanDelete] = useState(false);
  const [supersededLoanIds, setSupersededLoanIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [dialogTab, setDialogTab] = useState<UserDialogTab | null>(null);
  const [dialogLoanId, setDialogLoanId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const custRes = await fetch(`/api/customers/${id}`);
      if (custRes.ok) {
        const cData = await custRes.json();
        setCustomer(cData.customer);
        setLoans(cData.loans ?? []);
        setCanDelete(Boolean(cData.canDelete));
        setSupersededLoanIds(cData.supersededLoanIds ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeLoan = loans.find((l) => l.status === "ACTIVE");
  const isAdmin = profile?.role === "ADMIN";

  const openDialog = (tab: UserDialogTab, loanId?: string | null) => {
    setDialogLoanId(loanId ?? activeLoan?.id ?? loans[loans.length - 1]?.id ?? null);
    setDialogTab(tab);
  };

  return (
    <AppShell>
      {loading || !customer ? (
        <p className="text-sm text-slate-500">{t.common.loading}</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold text-primary">{customer.customer_code}</p>
              <h1 className="text-2xl font-bold text-slate-900">{customer.full_name}</h1>
              {(customer.mobile_number || customer.address) && (
                <p className="text-sm text-slate-600">
                  {[customer.mobile_number, customer.address].filter(Boolean).join(" • ")}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <>
                  <Button size="sm" variant="outline" onClick={() => openDialog("edit")} className="gap-1.5">
                    <Pencil className="h-3.5 w-3.5" />
                    {lang === "mr" ? "संपूर्ण संपादन" : "Edit User & Loan"}
                  </Button>
                  {activeLoan && (
                    <Button size="sm" variant="secondary" onClick={() => openDialog("preclose", activeLoan.id)} className="gap-1.5">
                      <Lock className="h-3.5 w-3.5" />
                      {t.loans.precloseLoan}
                    </Button>
                  )}
                  <Button size="sm" onClick={() => openDialog("new_loan")} className="gap-1.5">
                    <PlusCircle className="h-3.5 w-3.5" />
                    {t.customers.newLoan}
                  </Button>
                  {canDelete && (
                    <Button size="sm" variant="destructive" onClick={() => openDialog("delete")} className="gap-1.5">
                      <Trash2 className="h-3.5 w-3.5" />
                      {lang === "mr" ? "हटवा" : "Delete"}
                    </Button>
                  )}
                </>
              )}
              <StatusBadge status={customer.status} />
            </div>
          </div>

          {message && (
            <div
              className={`rounded-md border px-4 py-3 text-sm ${
                message.type === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {message.text}
            </div>
          )}

          {activeLoan && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">{t.customers.activeLoanBlock}</p>
                  <p className="mt-1 text-xs">
                    {t.loans.loanId}: <strong>{activeLoan.loan_code}</strong> |{" "}
                    {t.loans.remainingContractualRepayment}:{" "}
                    <strong>{formatINR(activeLoan.remaining_contractual_repayment)}</strong>
                  </p>
                </div>
              </div>
              <Link href={`/loans?customerId=${customer.id}&loanId=${activeLoan.id}`}>
                <Button size="sm">{t.common.viewLedger}</Button>
              </Link>
            </div>
          )}

          {/* Loan Terms History */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t.customers.loanHistory}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-left text-xs">
                <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">{t.loans.selectTerm}</th>
                    <th className="px-4 py-3">{t.loans.loanId}</th>
                    <th className="px-4 py-3">{lang === "mr" ? "दैनिक वसुली सुरू" : "Collection Start"}</th>
                    <th className="px-4 py-3">{t.loans.expectedEndDate}</th>
                    <th className="px-4 py-3">{t.loans.originalPrincipal}</th>
                    <th className="px-4 py-3">{t.loans.totalContractualRepayment}</th>
                    <th className="px-4 py-3">{t.loans.totalActualReceived}</th>
                    <th className="px-4 py-3">{t.loans.remainingContractualRepayment}</th>
                    <th className="px-4 py-3">{t.common.status}</th>
                    <th className="px-4 py-3">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {loans.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-slate-500">
                        {t.common.noData}
                      </td>
                    </tr>
                  ) : (
                    loans.map((loan) => {
                      const isHistoryOnly = supersededLoanIds.includes(loan.id);
                      return (
                      <tr key={loan.id} className={isHistoryOnly ? "bg-slate-50/70" : "hover:bg-slate-50"}>
                        <td className="px-4 py-3 font-semibold">
                          Term #{loan.term_number ?? 1}
                          {isHistoryOnly && (
                            <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                              {lang === "mr" ? "फक्त इतिहासासाठी" : "History Only"}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-primary">{loan.loan_code}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium">{formatDateDDMMYYYY(loan.start_date)}</p>
                          <p className="text-[10px] text-slate-500">
                            {lang === "mr" ? "दिले:" : "Given:"} {formatDateDDMMYYYY(getLoanDisbursedDate(loan.start_date))}
                          </p>
                        </td>
                        <td className="px-4 py-3">{formatDateDDMMYYYY(loan.expected_end_date)}</td>
                        <td className="px-4 py-3 font-medium">{formatINR(loan.principal_amount)}</td>
                        <td className="px-4 py-3">{formatINR(loan.total_contractual_repayment)}</td>
                        <td className="px-4 py-3 font-medium text-emerald-700">
                          {formatINR(loan.total_actual_received)}
                        </td>
                        <td className="px-4 py-3 font-semibold text-amber-800">
                          {formatINR(loan.remaining_contractual_repayment)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={loan.status} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <Link href={`/loans?customerId=${customer.id}&loanId=${loan.id}`}>
                              <Button size="sm" variant="outline" className="gap-1">
                                <BookOpen className="h-3.5 w-3.5" />
                                {t.common.viewLedger}
                              </Button>
                            </Link>
                            {isAdmin && (
                              <Button size="sm" variant="outline" onClick={() => openDialog("edit", loan.id)}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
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
      )}

      {dialogTab && customer && (
        <UserManagementDialog
          customerId={customer.id}
          initialLoanId={dialogLoanId}
          initialTab={dialogTab}
          onClose={() => setDialogTab(null)}
          onSuccess={(msg) => {
            const wasDelete = dialogTab === "delete";
            setDialogTab(null);
            if (wasDelete) {
              router.push("/customers");
              return;
            }
            if (msg) setMessage({ type: "ok", text: msg });
            loadData();
          }}
        />
      )}
    </AppShell>
  );
}
