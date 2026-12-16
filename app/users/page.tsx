"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { useLanguage } from "@/lib/i18n/context";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
import type { Profile, UserRole } from "@/types/database";

export default function UsersPage() {
  const { lang, t } = useLanguage();
  const [users, setUsers] = useState<Profile[]>([]);
  const [me, setMe] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, meRes] = await Promise.all([fetch("/api/users"), fetch("/api/auth/me")]);
      if (uRes.ok) {
        const data = await uRes.json();
        setUsers(data.users ?? []);
      }
      if (meRes.ok) {
        const m = await meRes.json();
        setMe(m.profile);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleUpdate = async (user: Profile, role: UserRole, isActive: boolean) => {
    setFeedback(null);
    const res = await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profile_id: user.id,
        role,
        is_active: isActive,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ type: "err", text: lang === "mr" ? data.message_mr : data.message });
      return;
    }
    setFeedback({ type: "ok", text: t.common.success });
    loadUsers();
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.users.title}</h1>
          <p className="text-sm text-slate-500">{t.users.subtitle}</p>
        </div>

        <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          <p>{t.users.selfRoleWarning}</p>
          <p>{t.users.bootstrapNotice}</p>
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

        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">{t.customers.fullName}</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">{t.common.role}</th>
                  <th className="px-4 py-3">{t.common.status}</th>
                  <th className="px-4 py-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      {t.common.loading}
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const isSelf = me?.id === u.id;
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-3 font-medium">
                          {u.full_name} {isSelf && <span className="text-primary">(You)</span>}
                        </td>
                        <td className="px-4 py-3 font-mono">{u.email}</td>
                        <td className="px-4 py-3">
                          <Select
                            disabled={isSelf}
                            value={u.role}
                            onChange={(e) => handleUpdate(u, e.target.value as UserRole, u.is_active)}
                            className="h-8 w-44 text-xs"
                          >
                            <option value="ADMIN">{t.roles.ADMIN}</option>
                            <option value="STAFF">{t.roles.STAFF}</option>
                            <option value="GUEST">{t.roles.GUEST}</option>
                          </Select>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={u.is_active ? "ACTIVE" : "ARCHIVED"} />
                        </td>
                        <td className="px-4 py-3">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isSelf}
                            onClick={() => handleUpdate(u, u.role, !u.is_active)}
                          >
                            {u.is_active ? t.common.inactive : t.common.active}
                          </Button>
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
