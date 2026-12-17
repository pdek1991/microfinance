"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Profile } from "@/types/database";

interface AuthContextValue {
  profile: Profile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  setProfile: React.Dispatch<React.SetStateAction<Profile | null>>;
}

const AuthContext = createContext<AuthContextValue>({
  profile: null,
  loading: false,
  refreshProfile: async () => {},
  setProfile: () => {},
});

export function AuthProvider({
  initialProfile,
  children,
}: {
  initialProfile: Profile | null;
  children: React.ReactNode;
}) {
  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [loading, setLoading] = useState<boolean>(!initialProfile);

  const refreshProfile = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (res.ok) {
        const data = await res.json();
        if (data?.profile) {
          setProfile(data.profile);
        } else {
          setProfile(null);
        }
      }
    } catch {
      // keep existing state on transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialProfile) {
      refreshProfile();
    }
  }, [initialProfile, refreshProfile]);

  return (
    <AuthContext.Provider value={{ profile, loading, refreshProfile, setProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
