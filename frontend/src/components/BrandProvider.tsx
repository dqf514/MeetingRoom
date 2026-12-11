import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getBranding } from '../api/endpoints';
import { getApiBase } from '../api/client';
import type { Branding } from '../api/types';

const DEFAULT_BRAND: Branding = { name: 'MeetingRoom', logo_url: '/favicon.png', version: 0 };

type BrandContextValue = Branding & {
  logoUrl: string;
  setBrand: (brand: Branding) => void;
};

const BrandContext = createContext<BrandContextValue>({ ...DEFAULT_BRAND, logoUrl: '/favicon.png', setBrand: () => {} });

export function BrandProvider({ children }: { children: ReactNode }) {
  const [brand, setBrand] = useState<Branding>(DEFAULT_BRAND);

  useEffect(() => {
    let active = true;
    void getBranding().then((value) => { if (active) setBrand(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const apiBase = getApiBase();
  const serverOrigin = apiBase.endsWith('/api/v1') ? apiBase.slice(0, -7) : '';
  const logoUrl = brand.logo_url.startsWith('http') ? brand.logo_url : `${serverOrigin}${brand.logo_url}`;
  useEffect(() => {
    document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]').forEach((link) => { link.href = logoUrl; });
  }, [logoUrl]);

  const value = useMemo(() => ({ ...brand, logoUrl, setBrand }), [brand, logoUrl]);
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

export function useBrand(): BrandContextValue {
  return useContext(BrandContext);
}

export function BrandMark({ className = 'h-9 w-9' }: { className?: string }) {
  const { name, logoUrl } = useBrand();
  return <img src={logoUrl} alt="" aria-hidden="true" className={`shrink-0 rounded-xl object-contain ${className}`} onError={(event) => { if (!event.currentTarget.src.endsWith('/favicon.png')) event.currentTarget.src = '/favicon.png'; }} title={name} />;
}
