"use client";

import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  type AeroShieldProfileDto,
  type SafetyBlockDto,
  type TrustedContactDto,
} from "@aeropool/shared";
import { Ban, CheckCircle2, ShieldAlert, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { StateBanner } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api-client";

export function AeroShieldSettingsPanel() {
  const { getToken } = useSupabaseAuth();
  const [profile, setProfile] = useState<AeroShieldProfileDto | null>(null);
  const [contacts, setContacts] = useState<TrustedContactDto[]>([]);
  const [blocks, setBlocks] = useState<SafetyBlockDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [conductChecked, setConductChecked] = useState(false);
  const [genderConsent, setGenderConsent] = useState(false);
  const [genderNotes, setGenderNotes] = useState("");

  const [cName, setCName] = useState("");
  const [cRel, setCRel] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cConsent, setCConsent] = useState(false);
  const [pendingDeleteContactId, setPendingDeleteContactId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getToken();
      if (!token) return;
      const [pRes, cRes, bRes] = await Promise.all([
        apiFetch<{ success: true; profile: AeroShieldProfileDto }>("/aeroshield/profile", {
          token,
        }),
        apiFetch<{ success: true; contacts: TrustedContactDto[] }>(
          "/aeroshield/trusted-contacts",
          { token },
        ),
        apiFetch<{ success: true; blocks: SafetyBlockDto[] }>("/aeroshield/blocks", { token }),
      ]);
      setProfile(pRes.profile);
      setContacts(cRes.contacts);
      setBlocks(bRes.blocks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load AeroShield settings.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAcceptConduct() {
    setBusy("conduct");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; profile: AeroShieldProfileDto }>(
        "/aeroshield/code-of-conduct/accept",
        {
          method: "POST",
          token,
          body: JSON.stringify({
            version: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
            accepted: true,
          }),
        },
      );
      setProfile(res.profile);
      setNotice("AeroShield Code of Conduct accepted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record acceptance.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRequestGenderEligibility() {
    setBusy("gender");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const res = await apiFetch<{ success: true; profile: AeroShieldProfileDto }>(
        "/aeroshield/gender-eligibility/request",
        {
          method: "POST",
          token,
          body: JSON.stringify({
            consentGranted: true,
            attestationMethod: "MANUAL_KYC_REVIEW",
            notes: genderNotes.trim() || undefined,
          }),
        },
      );
      setProfile(res.profile);
      setGenderNotes("");
      setGenderConsent(false);
      setNotice("Consent-based eligibility request submitted for human review.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit eligibility request.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAddContact(e: FormEvent) {
    e.preventDefault();
    setBusy("add-contact");
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      await apiFetch("/aeroshield/trusted-contacts", {
        method: "POST",
        token,
        body: JSON.stringify({
          name: cName.trim(),
          relationship: cRel.trim() || undefined,
          phone: cPhone.trim(),
          email: cEmail.trim() || undefined,
          consentConfirmed: true,
          notifyOnBoarding: true,
          notifyOnStart: true,
          notifyOnDelay: true,
          notifyOnSafetyAlert: true,
          notifyOnDropoff: true,
        }),
      });
      setCName("");
      setCRel("");
      setCPhone("");
      setCEmail("");
      setCConsent(false);
      setNotice("Trusted contact encrypted and saved.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save trusted contact.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteContact(id: string) {
    setBusy(`del-c-${id}`);
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/trusted-contacts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token,
      });
      setNotice("Trusted contact deleted and access revoked immediately.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove trusted contact.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveBlock(id: string) {
    setBusy(`del-b-${id}`);
    setError(null);
    try {
      const token = await getToken();
      await apiFetch(`/aeroshield/blocks/${encodeURIComponent(id)}`, {
        method: "DELETE",
        token,
      });
      setNotice("Private block removed.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove block.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card id="aeroshield" className="scroll-mt-32 border-slate-200/90 shadow-aero md:col-span-2">
      <CardHeader className="border-b border-slate-100 bg-[#F0FDFA]/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-[#0F172A]">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0D9488] text-white">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            AeroShield Trust & Safety
          </CardTitle>
          {profile && (
            <div className="flex flex-wrap gap-2">
              <Badge variant={profile.codeOfConductAccepted ? "emerald" : "warning"}>
                Code of Conduct: {profile.codeOfConductAccepted ? "Accepted" : "Required"}
              </Badge>
              <Badge
                variant={
                  profile.genderEligibilityStatus === "VERIFIED_WOMAN"
                    ? "emerald"
                    : profile.genderEligibilityStatus === "PENDING_REVIEW"
                      ? "sky"
                      : "outline"
                }
              >
                Women-Only Eligibility: {profile.genderEligibilityStatus.replace(/_/g, " ")}
              </Badge>
            </div>
          )}
        </div>
        <CardDescription className="text-[#475569]">
          Verified co-passenger protections, consent-based women&apos;s safety eligibility,
          encrypted Guardian Mode contacts, and private Never Match Again preferences.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-5 text-xs">
        {error && <StateBanner kind="error" message={error} />}
        {notice && <StateBanner kind="success" message={notice} />}
        {loading && !profile ? (
          <StateBanner kind="loading" message="Loading AeroShield settings..." />
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Code of Conduct */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-[#0B1426]">
                  1. Mandatory Code of Conduct ({AEROSHIELD_CODE_OF_CONDUCT_VERSION})
                </h3>
                {profile?.codeOfConductAccepted && (
                  <CheckCircle2 className="h-4 w-4 text-[#16A34A]" aria-hidden="true" />
                )}
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-600">
                {profile?.clauses.map((clause) => (
                  <li key={clause.id} className="rounded-lg bg-white p-2 border border-slate-100">
                    <strong className="text-[#0B1426]">{clause.title}:</strong> {clause.body}
                  </li>
                ))}
              </ul>
              {!profile?.codeOfConductAccepted ? (
                <div className="space-y-2 pt-1">
                  <label className="flex items-start gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={conductChecked}
                      onChange={(e) => setConductChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4"
                    />
                    I agree to follow the AeroShield Code of Conduct on every shared airport ride.
                  </label>
                  <Button
                    size="sm"
                    variant="teal"
                    disabled={!conductChecked || busy === "conduct"}
                    onClick={() => void handleAcceptConduct()}
                  >
                    Accept Code of Conduct
                  </Button>
                </div>
              ) : (
                <p className="text-[11px] font-medium text-[#15803D]">
                  Accepted on{" "}
                  {profile.codeOfConductAcceptedAt
                    ? new Date(profile.codeOfConductAcceptedAt).toLocaleString("en-IN")
                    : "file"}
                  .
                </p>
              )}
            </div>

            {/* Consent-Based Women's Safety Eligibility */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1426]">
                <ShieldAlert className="h-4 w-4 text-[#00897B]" aria-hidden="true" />
                2. Women&apos;s Safety Pooling Eligibility
              </h3>
              <p className="text-[11px] text-slate-600">
                {profile?.genderEligibilityPrivacyNote} Enabling a women-only preference during
                trip booking is never treated as proof of eligibility.
              </p>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs font-semibold text-[#0B1426]">
                  Current Status:{" "}
                  <span>{profile?.genderEligibilityStatus.replace(/_/g, " ") ?? "—"}</span>
                </p>
                {profile?.genderEligibilityNotes && (
                  <p className="mt-1 text-[11px] text-slate-600">{profile.genderEligibilityNotes}</p>
                )}
              </div>
              {profile?.genderEligibilityStatus !== "VERIFIED_WOMAN" &&
                profile?.genderEligibilityStatus !== "PENDING_REVIEW" && (
                  <div className="space-y-2">
                    <Input
                      placeholder="Optional note for human reviewer (do not enter ID numbers)"
                      value={genderNotes}
                      onChange={(e) => setGenderNotes(e.target.value)}
                      className="text-xs"
                    />
                    <label className="flex items-start gap-2 text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={genderConsent}
                        onChange={(e) => setGenderConsent(e.target.checked)}
                        className="mt-0.5 h-4 w-4"
                      />
                      I explicitly consent to human-reviewed eligibility verification for
                      women-only AeroPool rides.
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!genderConsent || busy === "gender"}
                      onClick={() => void handleRequestGenderEligibility()}
                    >
                      Request Eligibility Review
                    </Button>
                  </div>
                )}
            </div>

            {/* Guardian Mode Trusted Contacts */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1426]">
                <UserPlus className="h-4 w-4 text-[#00897B]" aria-hidden="true" />
                3. Guardian Mode Trusted Contacts ({contacts.length}/5)
              </h3>
              <p className="text-[11px] text-slate-600">
                Phones and emails are encrypted at rest (AES-256-GCM) and masked in the UI.
                Automated push alerts use OneSignal only for contacts with an AeroPool account;
                manual share/call links are provided otherwise.
              </p>

              {contacts.length > 0 && (
                <div className="space-y-1.5">
                  {contacts.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold text-[#0B1426]">
                          {c.name} {c.relationship ? `(${c.relationship})` : ""}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {c.phoneMasked}
                          {c.emailMasked ? ` • ${c.emailMasked}` : ""} •{" "}
                          {c.hasLinkedAccount ? "Push enabled" : "Manual share only"}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-red-700 hover:bg-red-50"
                        disabled={busy === `del-c-${c.id}`}
                        onClick={() => setPendingDeleteContactId(c.id)}
                      >
                        <Trash2 className="mr-1 h-3 w-3" aria-hidden="true" />
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddContact} className="space-y-2 pt-1">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    placeholder="Contact name *"
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    required
                    className="text-xs"
                  />
                  <Input
                    placeholder="Relationship (e.g. Sister)"
                    value={cRel}
                    onChange={(e) => setCRel(e.target.value)}
                    className="text-xs"
                  />
                  <Input
                    placeholder="Phone (+9198XXXXXXXX) *"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    required
                    className="text-xs"
                  />
                  <Input
                    type="email"
                    placeholder="Email (optional, enables push if registered)"
                    value={cEmail}
                    onChange={(e) => setCEmail(e.target.value)}
                    className="text-xs"
                  />
                </div>
                <label className="flex items-start gap-2 text-[11px] text-slate-700">
                  <input
                    type="checkbox"
                    checked={cConsent}
                    onChange={(e) => setCConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4"
                  />
                  I confirm I have this person&apos;s consent to receive trip updates and safety
                  alerts.
                </label>
                <Button
                  size="sm"
                  type="submit"
                  variant="teal"
                  disabled={!cConsent || contacts.length >= 5 || busy === "add-contact"}
                >
                  Save Trusted Contact
                </Button>
              </form>
            </div>

            {/* Never Match Again */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <h3 className="flex items-center gap-1.5 font-display text-sm font-bold text-[#0B1426]">
                <Ban className="h-4 w-4 text-rose-600" aria-hidden="true" />
                4. Never Match Again ({blocks.length})
              </h3>
              <p className="text-[11px] text-slate-600">
                Private blocks prevent future matching and dispatch with specific individuals. Your
                identity is never disclosed to the blocked person, and private blocks are kept
                separate from formal misconduct findings. You can block someone from a ride card.
              </p>
              {blocks.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 bg-white p-3 text-[11px] text-slate-500">
                  No private blocks configured.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {blocks.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold text-[#0B1426]">
                          {b.counterPartyMaskedName}{" "}
                          <span className="font-normal text-slate-500">({b.counterPartyRole})</span>
                        </p>
                        {b.note && <p className="text-[11px] text-slate-500">{b.note}</p>}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2"
                        disabled={busy === `del-b-${b.id}`}
                        onClick={() => void handleRemoveBlock(b.id)}
                      >
                        Unblock
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={Boolean(pendingDeleteContactId)}
        title="Remove trusted contact?"
        description="This contact will immediately lose Guardian Mode live trip alerts and access."
        confirmLabel="Remove contact"
        destructive
        busy={Boolean(pendingDeleteContactId && busy === `del-c-${pendingDeleteContactId}`)}
        onCancel={() => setPendingDeleteContactId(null)}
        onConfirm={() => {
          const id = pendingDeleteContactId;
          setPendingDeleteContactId(null);
          if (id) void handleDeleteContact(id);
        }}
      />
    </Card>
  );
}
