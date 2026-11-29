"use client";

import { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { ArrowRight, ArrowLeft, Eye, EyeOff, AlertCircle, ShieldCheck, Loader2 } from "lucide-react";
import axios from "axios";
import { API_ENDPOINTS } from "@/lib/api";
import { useTranslation } from "@/lib/i18n";
import { useBranding } from "@/lib/branding";
import { Logo, LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

const PHRASES = [
  "Everything connected. Everything yours.",
  "Your digital world, without boundaries.",
  "A quieter way to work.",
  "Technology should feel effortless.",
  "Your space. Your rules.",
  "Built around what matters.",
  "Less friction. More possibilities.",
  "The infrastructure behind your digital life.",
  "Private by design. Calm by default.",
  "Your files, your servers, your pace.",
];

function Field({ id, label, error, children, hint }: { id: string; label: string; error?: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-[13px] font-medium text-foreground">{label}</label>
        {hint}
      </div>
      {children}
      {error && <p id={`${id}-error`} className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

const inputCls = (invalid?: boolean) => cn(
  "w-full h-11 rounded-lg border bg-background px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/60",
  "outline-none transition-[border-color,box-shadow] focus:border-foreground/40 focus:ring-4 focus:ring-ring",
  invalid ? "border-red-500/60" : "border-border"
);

function LoginContent() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [otp, setOtp] = useState("");
  const [requiresTwoFactor, setRequiresTwoFactor] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState({ username: false, password: false });
  const [loading, setLoading] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, locale, setLocale } = useTranslation();
  const { cloudName } = useBranding();
  const reduceMotion = useReducedMotion();
  const otpRef = useRef<HTMLInputElement>(null);
  const redirectTo = searchParams.get("redirect");
  const es = locale !== "en";

  // One phrase per visit: picked once on mount, never re-rolled while typing.
  const [phrase, setPhrase] = useState<string | null>(null);
  useEffect(() => { setPhrase(PHRASES[Math.floor(Math.random() * PHRASES.length)]); }, []);

  useEffect(() => { if (requiresTwoFactor) otpRef.current?.focus(); }, [requiresTwoFactor]);

  const errors = useMemo(() => ({
    username: touched.username && !username.trim() ? (es ? "Introduce tu usuario" : "Enter your username") : undefined,
    password: touched.password && !password ? (es ? "Introduce tu contraseña" : "Enter your password") : undefined,
  }), [touched, username, password, es]);

  // Only allow same-site relative redirects (no open redirect to other origins)
  const safeRedirect = redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/dashboard";

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ username: true, password: true });
    if (!username.trim() || !password) return;
    if (requiresTwoFactor && otp.trim().length !== 6) return;
    setLoading(true);
    setError("");
    try {
      await axios.post(API_ENDPOINTS.AUTH.LOGIN, {
        username: username.trim(),
        password,
        remember,
        otp: requiresTwoFactor ? otp.trim() : undefined,
      }, { withCredentials: true });
      router.push(safeRedirect);
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 401 && err.response?.data?.requiresTwoFactor) {
        setRequiresTwoFactor(true);
        setOtp("");
        return;
      }
      if (status === 429) {
        const retryAfter = parseInt(err.response.headers["retry-after"] || "", 10);
        setError(Number.isFinite(retryAfter)
          ? (es ? `Demasiados intentos. Vuelve a intentarlo en ${Math.ceil(retryAfter / 60)} min.` : `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} min.`)
          : t("auth.tooManyAttempts"));
      } else if (!err.response) {
        setError(es ? "No se puede conectar con el servidor." : "Cannot reach the server.");
      } else if (status === 401) {
        setError(requiresTwoFactor
          ? (es ? "Código incorrecto o caducado." : "Invalid or expired code.")
          : (es ? "Usuario o contraseña incorrectos." : "Incorrect username or password."));
      } else {
        setError(err.response?.data?.message || t("auth.authFailed"));
      }
    } finally {
      setLoading(false);
    }
  };

  const fade = reduceMotion ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] as any } };

  return (
    <div className="min-h-dvh h-dvh w-full grid lg:grid-cols-2 bg-background overflow-y-auto">
      {/* ── Authentication panel ── */}
      <section className="relative flex flex-col min-h-full">
        {/* Mobile brand header */}
        <div className="lg:hidden bg-[#0b0b0c] text-white px-6 pt-8 pb-7">
          <div className="flex items-center gap-2.5">
            <LogoMark inverted className="w-7 h-7" />
            <span className="text-[12px] tracking-[0.2em] font-semibold">SHAKES</span>
          </div>
          {phrase && <p className="mt-6 text-[22px] leading-snug font-medium tracking-tight text-white/90">{phrase}</p>}
        </div>

        <header className="hidden lg:flex items-center justify-between px-10 pt-8">
          <Logo name={cloudName} />
          <button type="button" onClick={() => setLocale(es ? "en" : "es")}
            className="h-8 px-2.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted" aria-label="Language">
            {es ? "ES" : "EN"}
          </button>
        </header>

        <div className="flex-1 flex items-center justify-center px-6 py-10 sm:px-10">
          <motion.div {...fade} className="w-full max-w-[360px]">
            <div className="mb-8">
              <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
                {requiresTwoFactor ? (es ? "Verificación en dos pasos" : "Two-step verification") : (es ? "Bienvenido de nuevo" : "Welcome back")}
              </h1>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {requiresTwoFactor
                  ? (es ? "Introduce el código de 6 dígitos de tu app de autenticación." : "Enter the 6-digit code from your authenticator app.")
                  : (es ? `Accede a ${cloudName && !/cloud shakes/i.test(cloudName) ? cloudName : "tu espacio SHAKES"}.` : "Sign in to your SHAKES space.")}
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-5" noValidate>
              {!requiresTwoFactor ? (
                <>
                  <Field id="username" label={es ? "Usuario" : "Username"} error={errors.username}>
                    <input id="username" className={inputCls(!!errors.username)} value={username} autoFocus
                      onChange={e => setUsername(e.target.value)} onBlur={() => setTouched(s => ({ ...s, username: true }))}
                      autoComplete="username" autoCapitalize="none" spellCheck={false}
                      aria-invalid={!!errors.username} aria-describedby={errors.username ? "username-error" : undefined} />
                  </Field>

                  <Field id="password" label={es ? "Contraseña" : "Password"} error={errors.password}
                    hint={
                      <button type="button" onClick={() => setShowRecovery(v => !v)} className="text-[13px] text-muted-foreground hover:text-foreground">
                        {es ? "¿La has olvidado?" : "Forgot it?"}
                      </button>
                    }>
                    <div className="relative">
                      <input id="password" type={showPassword ? "text" : "password"} className={cn(inputCls(!!errors.password), "pr-11")}
                        value={password} onChange={e => setPassword(e.target.value)} onBlur={() => setTouched(s => ({ ...s, password: true }))}
                        autoComplete="current-password" aria-invalid={!!errors.password} aria-describedby={errors.password ? "password-error" : undefined} />
                      <button type="button" onClick={() => setShowPassword(v => !v)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-md text-muted-foreground hover:text-foreground"
                        aria-label={showPassword ? (es ? "Ocultar contraseña" : "Hide password") : (es ? "Mostrar contraseña" : "Show password")}>
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </Field>

                  <AnimatePresence>
                    {showRecovery && (
                      <motion.p initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
                        className="text-[13px] text-muted-foreground bg-muted rounded-lg px-3.5 py-3 overflow-hidden">
                        {es
                          ? "Este espacio es privado: un administrador puede restablecer tu contraseña desde Ajustes → Equipo."
                          : "This is a private space: an administrator can reset your password from Settings → Team."}
                      </motion.p>
                    )}
                  </AnimatePresence>

                  <label className="flex items-center gap-2.5 text-[14px] text-foreground select-none cursor-pointer w-fit">
                    <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)}
                      className="w-4 h-4 rounded border-border accent-[var(--primary)]" />
                    {es ? "Mantener la sesión iniciada" : "Keep me signed in"}
                  </label>
                </>
              ) : (
                <Field id="otp" label={es ? "Código de verificación" : "Verification code"}>
                  <input id="otp" ref={otpRef} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
                    value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className={cn(inputCls(), "text-center text-xl tracking-[0.5em] font-medium tabular-nums")} placeholder="••••••" />
                </Field>
              )}

              <AnimatePresence>
                {error && (
                  <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="flex items-start gap-2.5 rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3.5 py-3 text-[13px] text-red-700 dark:text-red-400" role="alert">
                    <AlertCircle className="w-4 h-4 mt-px shrink-0" /> {error}
                  </motion.div>
                )}
              </AnimatePresence>

              <button type="submit" disabled={loading || (requiresTwoFactor && otp.length !== 6)}
                className="group w-full h-11 rounded-lg bg-primary text-primary-foreground text-[15px] font-medium inline-flex items-center justify-center gap-2 transition-[opacity,transform] hover:opacity-90 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none">
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {loading ? (es ? "Accediendo…" : "Signing in…") : requiresTwoFactor ? (es ? "Verificar" : "Verify") : (es ? "Acceder" : "Sign in")}
                {!loading && <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />}
              </button>

              {requiresTwoFactor && (
                <button type="button" onClick={() => { setRequiresTwoFactor(false); setOtp(""); setError(""); }}
                  className="w-full inline-flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="w-3.5 h-3.5" /> {es ? "Volver" : "Back"}
                </button>
              )}
            </form>
          </motion.div>
        </div>

        <footer className="px-6 sm:px-10 pb-7 flex items-center justify-between text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" /> {es ? "Conexión cifrada" : "Encrypted connection"}</span>
          <span>© {new Date().getFullYear()} SHAKES</span>
        </footer>
      </section>

      {/* ── Brand experience panel ── */}
      <section className="hidden lg:flex relative bg-[#0b0b0c] text-white overflow-hidden items-center justify-center p-16">
        {/* Very subtle structure: fine grid + soft vignette */}
        <div aria-hidden className="absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)", backgroundSize: "64px 64px", maskImage: "radial-gradient(ellipse at center, black 30%, transparent 75%)" }} />
        <div className="absolute top-10 left-12 flex items-center gap-2.5 text-white/80">
          <LogoMark inverted className="w-7 h-7" />
          <span className="text-[11px] tracking-[0.24em] font-semibold">SHAKES</span>
        </div>
        <AnimatePresence>
          {phrase && (
            <motion.blockquote
              key={phrase}
              initial={reduceMotion ? false : { opacity: 0, y: 14, filter: "blur(6px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
              className="relative max-w-[30rem] text-center text-[44px] leading-[1.08] font-medium tracking-[-0.03em] text-white"
            >
              {phrase}
            </motion.blockquote>
          )}
        </AnimatePresence>
        <p className="absolute bottom-10 left-12 right-12 flex justify-between text-[11px] text-white/40 tracking-wide">
          <span>Private cloud · Storage · Infrastructure</span>
          <span>shakes.es</span>
        </p>
      </section>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
