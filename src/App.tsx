import type { Plan } from './lib/holiday';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef } from 'react';
import { supabase, missingSupabaseEnvVars, billingTestMode } from './lib/supabase';
import { billingTestUrl, checkoutMatchesEnvironment } from './lib/billingTestRouting';
import { readPendingLicense, rememberPendingLicense, forgetPendingLicense, pendingPaymentReference, type PendingLicense } from './lib/pendingLicense';
import {
    abortable,
    withDeadline,
    createCheckoutScriptLoader,
    continueAfterSignIn,
    recoverLicenseKeyAutomatically,
    REQUEST_TIMEOUT_MS,
    LICENSE_LOOKUP_TIMEOUT_MS,
    CHECKOUT_TIMEOUT_MS,
} from './lib/checkoutReliability';
import MarketingSite from './marketing/MarketingSite';
import { productionRelease } from './lib/productionRelease';
import { previewRelease } from './lib/previewRelease';
import { getTrialDeviceId } from './lib/trialDevice';
import './marketing/account-dialogs.css';
import { messageCode, reportWebError } from './lib/errorReports';

declare global {
    interface Window {
        Razorpay?: new (options: Record<string, unknown>) => {
            open: () => void;
            on?: (event: 'payment.failed', handler: (response: { error?: Record<string, unknown> }) => void) => void;
        };
    }
}

import {
    AuthGateModal,
    TrialKeyModal,
    InstallGuideModal,
    type InstallGuideRelease,
    MacComingSoonModal,
    PaymentSupportModal,
    PaidLicenseModal,
    PendingLicenseModal,
    CheckoutStatus,
} from './marketing/AccountDialogs';

import { trackWebEvent } from './lib/productAnalytics';

export default function App({ path }: { path?: string }) {
    const windowsDownloadUrl = productionRelease.windowsDownloadUrl;
    const defaultSupabaseUrl = 'https://vsybqtunyuanxspxhzue.supabase.co';
    const supabaseFunctionsBaseUrl = import.meta.env.VITE_SUPABASE_URL || defaultSupabaseUrl;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
    type DownloadIntent = 'download' | 'download_preview';
    type AuthIntent = DownloadIntent | `upgrade_${Plan}` | `recover_${Plan}`;
    const AUTH_INTENT_STORAGE_KEY = 'hintio_auth_intent';
    const checkoutInFlightRef = useRef(false);
    const checkoutScriptLoaderRef = useRef<(() => Promise<boolean>) | null>(null);
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [isSigningIn, setIsSigningIn] = useState(false);
    const [authError, setAuthError] = useState<string | null>(null);
    // Every sign-in, trial or key-recovery error the page shows is reported (once per message every 30 s).
    useEffect(() => {
        if (authError) reportWebError(`shown_error:${messageCode(authError)}`, `Website showed: ${authError}`, { severity: 'warning', message: authError });
    }, [authError]);
    const [authIntent, setAuthIntent] = useState<AuthIntent>('download');
    const [isTrialModalOpen, setIsTrialModalOpen] = useState(false);
    const [trialKey, setTrialKey] = useState('');
    const [isKeyCopied, setIsKeyCopied] = useState(false);
    const [isMacModalOpen, setIsMacModalOpen] = useState(false);
    const [installGuide, setInstallGuide] = useState<InstallGuideRelease | null>(null);
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
    const [isPaidLicenseModalOpen, setIsPaidLicenseModalOpen] = useState(false);
    const [paidLicenseKey, setPaidLicenseKey] = useState('');
    const [paidLicensePlan, setPaidLicensePlan] = useState<Plan>('monthly');
    const [isPaidLicenseCopied, setIsPaidLicenseCopied] = useState(false);
    const [pendingLicense, setPendingLicense] = useState<PendingLicense | null>(() => {
        try {
            return readPendingLicense(window.localStorage, window.sessionStorage);
        } catch {
            return null;
        }
    });
    const [isPendingLicenseOpen, setIsPendingLicenseOpen] = useState(Boolean(pendingLicense));
    const [isRecoveringLicense, setIsRecoveringLicense] = useState(false);
    const licenseRecoveryInFlightRef = useRef(false);
    const licenseRecoveryControllerRef = useRef<AbortController | null>(null);

    const hasOpenDialog =
        isAuthModalOpen ||
        isTrialModalOpen ||
        isMacModalOpen ||
        isPaymentModalOpen ||
        isPaidLicenseModalOpen ||
        isPendingLicenseOpen ||
        installGuide !== null;
    useEffect(() => {
        if (!hasOpenDialog) return;
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const getControls = () =>
            Array.from(
                document.querySelectorAll<HTMLElement>(
                    '[role="dialog"] button:not(:disabled), [role="dialog"] a[href], [role="dialog"] input:not(:disabled)'
                )
            );
        const frame = requestAnimationFrame(() => getControls()[0]?.focus());
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsTrialModalOpen(false);
                setIsAuthModalOpen(false);
                setIsMacModalOpen(false);
                setIsPaymentModalOpen(false);
                setIsPaidLicenseModalOpen(false);
                setIsPendingLicenseOpen(false);
                setInstallGuide(null);
            }
            if (event.key !== 'Tab') return;
            const controls = getControls();
            const first = controls[0];
            const last = controls.at(-1);
            if (!first) return;
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
            cancelAnimationFrame(frame);
            document.body.style.overflow = previousOverflow;
            document.removeEventListener('keydown', onKeyDown);
            previousFocus?.focus();
        };
    }, [hasOpenDialog, isTrialModalOpen]);

    const loadRazorpayScript = () => {
        checkoutScriptLoaderRef.current ??= createCheckoutScriptLoader({
            isReady: () => Boolean(window.Razorpay),
            create: () => document.createElement('script'),
            append: script => document.body.appendChild(script as HTMLScriptElement),
        });
        return checkoutScriptLoaderRef.current();
    };

    const downloadAfterTrialKey = () => {
        setIsTrialModalOpen(false);
        setIsKeyCopied(false);
        triggerDownload(authIntent === 'download_preview' ? 'preview' : 'production');
    };

    // Without clipboard permission the key is selected instead, so Ctrl+C still works.
    const copyKey = async (key: string) => {
        try {
            await navigator.clipboard.writeText(key);
            return true;
        } catch {
            const shown = document.querySelector('.access-key-ticket code');
            if (shown) window.getSelection()?.selectAllChildren(shown);
            return false;
        }
    };

    const handleCopyTrialKey = async () => {
        if (trialKey) setIsKeyCopied(await copyKey(trialKey));
    };

    const triggerDownload = (channel: 'preview' | 'production' = 'production') => {
        const release = channel === 'preview' ? previewRelease : productionRelease;
        const url = channel === 'preview' ? previewRelease.windowsDownloadUrl : windowsDownloadUrl;
        trackWebEvent('download_clicked', channel);
        window.open(url, '_blank', 'noopener,noreferrer');
        // The installer is unsigned, so walk people through the Windows SmartScreen prompt.
        setInstallGuide({ version: release.version, windowsDownloadUrl: url, checksumUrl: release.checksumUrl });
    };

    const fetchPaidLicenseKey = async (plan: Plan, signal: AbortSignal) => {
        const client = supabase;
        if (!client) throw new Error('Supabase is not configured');
        return recoverLicenseKeyAutomatically(
            plan,
            (requestedPlan, signal) =>
                client.functions.invoke('get-my-license', {
                    body: { plan: requestedPlan, paymentId: pendingPaymentReference(requestedPlan, window.localStorage, window.sessionStorage) },
                    signal,
                    timeout: LICENSE_LOOKUP_TIMEOUT_MS,
                }),
            signal
        );
    };

    const issuePaidLicenseKey = async (
        plan: Plan,
        paymentResponse?: {
            razorpay_payment_id?: string;
            razorpay_order_id?: string;
            razorpay_subscription_id?: string;
            razorpay_signature?: string;
        }
    ) => {
        if (!supabase) {
            throw new Error('Supabase is not configured');
        }

        const { data, error } = await withDeadline(signal =>
            supabase.functions.invoke('issue-paid-license', {
                signal,
                timeout: REQUEST_TIMEOUT_MS,
                body: {
                    plan,
                    paymentId: paymentResponse?.razorpay_payment_id ?? null,
                    orderId: paymentResponse?.razorpay_order_id ?? null,
                    subscriptionId: paymentResponse?.razorpay_subscription_id ?? null,
                    signature: paymentResponse?.razorpay_signature ?? null,
                },
            })
        );

        if (error || !data?.licenseKey) {
            throw new Error(error?.message ?? 'Issue paid license function failed');
        }

        return String(data.licenseKey);
    };

    const handleCopyPaidLicenseKey = async () => {
        if (paidLicenseKey) setIsPaidLicenseCopied(await copyKey(paidLicenseKey));
    };

    // A paid customer can keep using the page while the existing issuer/webhook finishes.
    // Retry only reads the authenticated license endpoint; it never creates another payment.
    const deliverPaidLicense = async (plan: Plan, paymentResponse?: Parameters<typeof issuePaidLicenseKey>[1]) => {
        if (licenseRecoveryInFlightRef.current) {
            setIsPendingLicenseOpen(true);
            return;
        }
        licenseRecoveryInFlightRef.current = true;
        const controller = new AbortController();
        licenseRecoveryControllerRef.current = controller;
        const earlier = pendingLicense?.plan === plan ? pendingLicense.reference : '';
        const pending = { plan, reference: paymentResponse?.razorpay_payment_id || earlier };
        // Only a payment blocks further purchases. Asking for a key proves nothing, so it is not remembered.
        if (pending.reference) {
            setPendingLicense(pending);
            try {
                rememberPendingLicense(pending, window.localStorage, window.sessionStorage);
            } catch {
                /* Storage may be unavailable. */
            }
        }
        setIsPendingLicenseOpen(true);
        setIsRecoveringLicense(true);
        setIsCheckoutLoading(false);
        try {
            let key: string;
            if (paymentResponse) {
                try {
                    key = await abortable(issuePaidLicenseKey(plan, paymentResponse), controller.signal);
                } catch (error) {
                    controller.signal.throwIfAborted();
                    reportWebError('paid_issue_retrying', 'Paid key not issued right after payment; looking it up instead', {
                        severity: 'warning',
                        error,
                        where: `${plan} ${pending.reference}`,
                    });
                    key = await fetchPaidLicenseKey(plan, controller.signal);
                }
            } else {
                key = await fetchPaidLicenseKey(plan, controller.signal);
            }
            controller.signal.throwIfAborted();
            setPaidLicensePlan(plan);
            setPaidLicenseKey(key);
            setIsPaidLicenseCopied(false);
            setIsPendingLicenseOpen(false);
            setIsPaidLicenseModalOpen(true);
            // Finding another plan's key leaves a payment that is still waiting for its own.
            if (pending.reference || !pendingLicense) {
                setPendingLicense(null);
                try {
                    forgetPendingLicense(window.localStorage, window.sessionStorage);
                } catch {
                    /* Keep the delivered key visible. */
                }
            }
        } catch (error) {
            // Keep the pending reference on navigation; mounting again resumes automatic lookup.
            if (!controller.signal.aborted)
                reportWebError('paid_delivery_failed', 'A paying customer has not received their key yet', {
                    severity: 'critical',
                    error,
                    where: `${plan} ${pending.reference || 'no payment reference'}`,
                });
        } finally {
            if (licenseRecoveryControllerRef.current === controller) {
                licenseRecoveryControllerRef.current = null;
                licenseRecoveryInFlightRef.current = false;
                setIsRecoveringLicense(false);
            }
        }
    };

    useEffect(() => {
        const resumeController = new AbortController();
        if (pendingLicense) void handleRecoverLicense(pendingLicense.plan, resumeController.signal);
        return () => {
            resumeController.abort();
            licenseRecoveryControllerRef.current?.abort();
            licenseRecoveryControllerRef.current = null;
            licenseRecoveryInFlightRef.current = false;
        };
        // Resume once after a reload; the lookup continues until delivery or unmount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Closing the panel ends a search that has no payment behind it, so it cannot swallow a later purchase.
    useEffect(() => {
        if (!isPendingLicenseOpen && !pendingLicense) licenseRecoveryControllerRef.current?.abort();
    }, [isPendingLicenseOpen, pendingLicense]);

    const handleRecoverLicense = async (plan: Plan, resumeSignal?: AbortSignal) => {
        setAuthError(null);
        setAuthIntent(`recover_${plan}`);
        try {
            if (!supabase) throw new Error('Key recovery is temporarily unavailable. Contact support; do not pay again.');
            const { data, error } = await withDeadline(signal => abortable(supabase.auth.getSession(), signal), REQUEST_TIMEOUT_MS, resumeSignal);
            resumeSignal?.throwIfAborted();
            if (error) throw error;
            if (!data.session) {
                setIsPendingLicenseOpen(false);
                setIsAuthModalOpen(true);
                return;
            }
            setIsAuthModalOpen(false);
            await deliverPaidLicense(plan);
        } catch {
            if (resumeSignal?.aborted) return;
            setIsPendingLicenseOpen(false);
            setAuthError('Could not restore your account. Sign in with the account you paid with; do not pay again.');
            setIsAuthModalOpen(true);
        }
    };

    const startRazorpayCheckout = async (plan: Plan) => {
        if (pendingLicense) {
            await handleRecoverLicense(pendingLicense.plan);
            return;
        }
        if (checkoutInFlightRef.current) return;
        checkoutInFlightRef.current = true;
        setIsCheckoutLoading(true);
        try {
            await withDeadline(async signal => {
                if (!supabase) {
                    setAuthError(`Supabase is not configured. Missing: ${missingSupabaseEnvVars.join(', ')}`);
                    setIsAuthModalOpen(true);
                    return;
                }

                const { data: sessionData } = await abortable(supabase.auth.getSession(), signal);

                if (!sessionData.session) {
                    setAuthIntent(`upgrade_${plan}`);
                    setIsAuthModalOpen(true);
                    return;
                }

                const getJwtIat = (accessToken: string) => {
                    try {
                        const [, payloadBase64] = accessToken.split('.');
                        if (!payloadBase64) return null;
                        const normalized = payloadBase64.replace(/-/g, '+').replace(/_/g, '/');
                        const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
                        const decoded = JSON.parse(window.atob(padded)) as { iat?: number };
                        return typeof decoded.iat === 'number' ? decoded.iat : null;
                    } catch {
                        return null;
                    }
                };

                const waitForTokenNotInFuture = async (accessToken: string) => {
                    const iat = getJwtIat(accessToken);
                    const nowSec = Math.floor(Date.now() / 1000);
                    if (iat && iat > nowSec + 1) {
                        const waitMs = Math.max(0, (iat - nowSec + 1) * 1000);
                        await abortable(new Promise(resolve => setTimeout(resolve, waitMs)), signal);
                    }
                };

                setIsCheckoutLoading(true);

                const isScriptLoaded = await abortable(loadRazorpayScript(), signal);
                if (!isScriptLoaded || !window.Razorpay) {
                    reportWebError('checkout_script_failed', 'Razorpay checkout script did not load', { where: plan });
                    setIsCheckoutLoading(false);
                    setIsPaymentModalOpen(true);
                    return;
                }

                let activeAccessToken = sessionData.session.access_token;
                await waitForTokenNotInFuture(activeAccessToken);

                const invokeCheckout = async (accessToken: string) =>
                    await abortable(
                        supabase.functions.invoke('create-razorpay-checkout', {
                            signal,
                            timeout: REQUEST_TIMEOUT_MS,
                            body: { plan },
                            headers: {
                                Authorization: `Bearer ${accessToken}`,
                            },
                        }),
                        signal
                    );

                const invokeCheckoutViaFetch = async (accessToken: string) => {
                    if (!supabaseAnonKey) {
                        return {
                            ok: false,
                            status: null as number | null,
                            data: null as Record<string, unknown> | null,
                            body: 'Missing VITE_SUPABASE_ANON_KEY for fetch fallback.',
                        };
                    }

                    const response = await fetch(
                        billingTestUrl(
                            `${supabaseFunctionsBaseUrl}/functions/v1/create-razorpay-checkout`,
                            billingTestMode,
                            supabaseFunctionsBaseUrl
                        ),
                        {
                            method: 'POST',
                            signal,
                            headers: {
                                'Content-Type': 'application/json',
                                apikey: supabaseAnonKey,
                                Authorization: `Bearer ${accessToken}`,
                            },
                            body: JSON.stringify({ plan }),
                        }
                    );

                    const bodyText = await abortable(response.text(), signal);
                    let parsedBody: Record<string, unknown> | null = null;
                    try {
                        parsedBody = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : null;
                    } catch {
                        parsedBody = null;
                    }

                    return {
                        ok: response.ok,
                        status: response.status,
                        data: parsedBody,
                        body: bodyText,
                    };
                };

                let { data: checkoutData, error: checkoutError } = await invokeCheckout(activeAccessToken);

                const getCheckoutErrorStatus = (error: unknown) => {
                    const directStatus = (error as { status?: unknown } | null)?.status;
                    if (typeof directStatus === 'number') return directStatus;

                    const contextStatus = (error as { context?: { status?: unknown } } | null)?.context?.status;
                    if (typeof contextStatus === 'number') return contextStatus;

                    const responseStatus = (error as { response?: { status?: unknown } } | null)?.response?.status;
                    if (typeof responseStatus === 'number') return responseStatus;

                    return null;
                };

                const readCheckoutErrorContext = async (error: unknown) => {
                    try {
                        const context = (error as { context?: Response } | null)?.context;
                        if (!context) {
                            return {
                                status: null,
                                body: null,
                            };
                        }

                        const body = await abortable(context.clone().text(), signal);
                        return {
                            status: context.status,
                            body,
                        };
                    } catch {
                        return {
                            status: null,
                            body: null,
                        };
                    }
                };

                const initialCheckoutStatus = getCheckoutErrorStatus(checkoutError);
                const shouldRetryForAuth = initialCheckoutStatus === 401;

                if (shouldRetryForAuth) {
                    const { data: refreshedSessionData, error: refreshError } = await abortable(supabase.auth.refreshSession(), signal);

                    if (!refreshError && refreshedSessionData.session?.access_token) {
                        activeAccessToken = refreshedSessionData.session.access_token;
                        await waitForTokenNotInFuture(activeAccessToken);
                        ({ data: checkoutData, error: checkoutError } = await invokeCheckout(activeAccessToken));

                        const postRetryStatus = getCheckoutErrorStatus(checkoutError);
                        if ((postRetryStatus === 401 || !checkoutData) && activeAccessToken) {
                            const fallbackResult = await invokeCheckoutViaFetch(activeAccessToken);

                            if (fallbackResult.ok && fallbackResult.data) {
                                checkoutData = fallbackResult.data as typeof checkoutData;
                                checkoutError = null;
                            }
                        }
                    }
                }

                const finalCheckoutStatus = getCheckoutErrorStatus(checkoutError);

                const checkoutErrorContext = await readCheckoutErrorContext(checkoutError);

                if (checkoutError || !checkoutData?.keyId || (billingTestMode && !checkoutMatchesEnvironment(checkoutData.keyId, true))) {
                    reportWebError('checkout_create_failed', 'Checkout could not be created', {
                        status: finalCheckoutStatus,
                        message: String(checkoutErrorContext.body || checkoutError?.message || (checkoutData ? 'No Razorpay key in the answer' : 'No answer')).slice(0, 300),
                        where: plan,
                    });
                    setIsCheckoutLoading(false);
                    setIsPaymentModalOpen(true);
                    return;
                }

                const options: Record<string, unknown> = {
                    key: checkoutData.keyId,
                    name: checkoutData.name ?? 'hintio',
                    description: checkoutData.description ?? 'hintio payment',
                    prefill: checkoutData.prefill ?? {},
                    readonly: {
                        email: true,
                    },
                    notes: {
                        plan_type: plan,
                    },
                    handler: async (paymentResponse?: {
                        razorpay_payment_id?: string;
                        razorpay_order_id?: string;
                        razorpay_subscription_id?: string;
                        razorpay_signature?: string;
                    }) => {
                        await deliverPaidLicense(plan, paymentResponse);
                    },
                    modal: {
                        ondismiss: () => setIsCheckoutLoading(false),
                    },
                    theme: {
                        color: '#dcff00',
                    },
                };

                if (checkoutData.mode === 'subscription') {
                    options.subscription_id = checkoutData.subscriptionId;
                } else {
                    options.order_id = checkoutData.orderId;
                    options.amount = checkoutData.amount;
                    options.currency = checkoutData.currency;
                }
                signal.throwIfAborted();
                const razorpay = new window.Razorpay(options);
                // A declined card or cancelled bank page: the customer can retry, but the owner should see it.
                razorpay.on?.('payment.failed', response => {
                    const e = response?.error || {};
                    reportWebError('payment_failed', 'Razorpay payment failed', {
                        severity: 'warning',
                        message: [e.code, e.reason, e.description, e.step, e.source].filter(Boolean).map(String).join(' · ').slice(0, 300),
                        where: plan,
                    });
                });
                razorpay.open();
                setIsCheckoutLoading(false);
            }, CHECKOUT_TIMEOUT_MS);
        } catch (error) {
            reportWebError('checkout_failed', 'Checkout failed before Razorpay opened', { error, where: plan });
            setIsPaymentModalOpen(true);
        } finally {
            checkoutInFlightRef.current = false;
            setIsCheckoutLoading(false);
        }
    };

    useEffect(() => {
        let cancelled = false;
        let stopWaiting: (() => void) | undefined;
        const runPostAuthAction = async () => {
            if (!supabase) return;

            const params = new URLSearchParams(window.location.search);
            const intentParam = params.get('intent');
            const legacyDownloadParam = params.get('download') === '1';
            const storedIntent = window.localStorage.getItem(AUTH_INTENT_STORAGE_KEY);
            const hasAuthCallbackMarkers = Boolean(
                params.get('code') || params.get('access_token') || params.get('refresh_token') || params.get('error')
            );

            const validIntents = ['download', 'download_preview', 'upgrade_monthly', 'upgrade_yearly', 'upgrade_holiday', 'recover_monthly', 'recover_yearly', 'recover_holiday'];
            const intent =
                intentParam && validIntents.includes(intentParam)
                    ? (intentParam as AuthIntent)
                    : storedIntent && validIntents.includes(storedIntent)
                      ? (storedIntent as AuthIntent)
                      : legacyDownloadParam
                        ? 'download'
                        : null;

            if (!intent) return;

            const clearIntentMarkers = () => {
                window.localStorage.removeItem(AUTH_INTENT_STORAGE_KEY);
                params.delete('intent');
                params.delete('download');
                const nextSearch = params.toString();
                const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
                window.history.replaceState({}, '', nextUrl);
            };

            const continueIntent = async (activeIntent: AuthIntent) => {
                clearIntentMarkers();

                if (activeIntent.startsWith('recover_')) {
                    setIsAuthModalOpen(false);
                    await deliverPaidLicense(activeIntent.slice('recover_'.length) as Plan);
                    return;
                }

                if (activeIntent === 'upgrade_monthly') {
                    await startRazorpayCheckout('monthly');
                    return;
                }

                if (activeIntent === 'upgrade_holiday') {
                    await startRazorpayCheckout('holiday');
                    return;
                }

                if (activeIntent === 'upgrade_yearly') {
                    await startRazorpayCheckout('yearly');
                    return;
                }

                setAuthIntent(activeIntent);
                if (!productionRelease.freeTrialsEnabled) {
                    setIsAuthModalOpen(false);
                    triggerDownload(activeIntent === 'download_preview' ? 'preview' : 'production');
                    return;
                }
                await claimTrialAndDownload();
            };

            const { data } = await withDeadline(signal => abortable(supabase.auth.getSession(), signal));
            if (cancelled) return;

            if (data.session) {
                await continueIntent(intent);
                return;
            }

            if (!hasAuthCallbackMarkers) {
                window.localStorage.removeItem(AUTH_INTENT_STORAGE_KEY);
                return;
            }

            stopWaiting = continueAfterSignIn({
                subscribe: onSession => {
                    const { data } = supabase.auth.onAuthStateChange((event, session) => {
                        if (event === 'SIGNED_IN' && session) onSession(session);
                    });
                    return () => data.subscription.unsubscribe();
                },
                onSuccess: () => {
                    if (!cancelled)
                        void continueIntent(intent).catch(() => {
                            setAuthError('Unable to finish signing in. Please try again.');
                            setIsAuthModalOpen(true);
                        });
                },
                onTimeout: () => {
                    if (cancelled) return;
                    setAuthError('Google login did not finish. Please try signing in again.');
                    setIsAuthModalOpen(true);
                },
            });
        };

        void runPostAuthAction().catch(() => {
            if (cancelled) return;
            setAuthError('Unable to finish signing in. Please try again.');
            setIsAuthModalOpen(true);
        });
        return () => {
            cancelled = true;
            stopWaiting?.();
        };
    }, []);

    const startGoogleSignIn = async () => {
        setAuthError(null);

        if (!supabase) {
            setAuthError(`Supabase is not configured. Missing: ${missingSupabaseEnvVars.join(', ')}`);
            return;
        }

        setIsAuthModalOpen(false);
        setIsSigningIn(true);
        try {
            window.localStorage.setItem(AUTH_INTENT_STORAGE_KEY, authIntent);
        } catch {
            // The intent also travels in the return address.
        }

        const redirectTo = (() => {
            const redirectUrl = new URL(window.location.href);
            if ((authIntent === 'download_preview' || authIntent === 'download') && redirectUrl.pathname.replace(/\/$/, '') === '/download') {
                redirectUrl.pathname = '/';
            }
            redirectUrl.hash = '';
            redirectUrl.search = '';
            redirectUrl.searchParams.set('intent', authIntent);
            return redirectUrl.toString();
        })();

        try {
            const { data, error } = await supabase.auth.signInWithOAuth({
                provider: 'google',
                options: {
                    redirectTo,
                    skipBrowserRedirect: true,
                },
            });
            if (error) throw error;
            if (!data?.url) throw new Error('Google sign-in did not return an address.');
            window.location.assign(data.url);
        } catch (error) {
            setAuthError(error instanceof Error ? error.message : 'Could not open Google sign-in. Please retry.');
            setIsSigningIn(false);
            setIsAuthModalOpen(true);
        }
    };

    const claimTrialAndDownload = async () => {
        if (!supabase) {
            setAuthError('Sign-in is not configured. Please contact support.');
            setIsAuthModalOpen(true);
            return;
        }
        try {
            const deviceId = getTrialDeviceId(window.localStorage);
            const { data, error } = await withDeadline(signal => supabase.functions.invoke('claim-trial-access', { body: { deviceId }, signal }));
            if (error || !data?.access_key) {
                let message = 'Could not retrieve your trial key. Please retry.';
                const context = (error as { context?: Response } | null)?.context;
                if (context instanceof Response) {
                    const detail = await context
                        .clone()
                        .json()
                        .catch(() => null);
                    if (typeof detail?.error === 'string') message = detail.error;
                }
                throw new Error(message);
            }
            setTrialKey(String(data.access_key));
            setIsKeyCopied(false);
            setIsAuthModalOpen(false);
            setIsTrialModalOpen(true);
        } catch (error) {
            setAuthError(error instanceof Error ? error.message : 'Could not retrieve your trial key. Please retry.');
            setIsAuthModalOpen(true);
        }
    };
    const handleDownloadClick = async (intent: DownloadIntent = 'download') => {
        if (!productionRelease.freeTrialsEnabled) {
            triggerDownload(intent === 'download_preview' ? 'preview' : 'production');
            return;
        }
        trackWebEvent('trial_clicked', 'free_trial');
        setAuthError(null);
        setAuthIntent(intent);
        if (!supabase) {
            setAuthError('Sign-in is not configured. Please contact support.');
            setIsAuthModalOpen(true);
            return;
        }
        const { data, error } = await withDeadline(signal => abortable(supabase.auth.getSession(), signal)).catch(() => ({ data: null, error: true }));
        if (error || !data) {
            setAuthError('Could not check sign-in. Please retry.');
            setIsAuthModalOpen(true);
            return;
        }
        if (data.session) {
            await claimTrialAndDownload();
            return;
        }
        setIsAuthModalOpen(true);
    };

    const handleMacDownloadClick = () => {
        setIsMacModalOpen(true);
    };

    const handleUpgradeClick = async (plan: Plan) => {
        trackWebEvent('upgrade_clicked', plan);
        setAuthError(null);
        setAuthIntent(`upgrade_${plan}`);
        await startRazorpayCheckout(plan);
    };

    return (
        <div className="bg-charcoal min-h-screen text-white selection:bg-mint selection:text-charcoal">
            <div inert={hasOpenDialog}>
                <MarketingSite
                    path={path}
                    onDownload={() => handleDownloadClick()}
                    onPreviewDownload={() => handleDownloadClick('download_preview')}
                    onUpgrade={handleUpgradeClick}
                    onRecover={handleRecoverLicense}
                    onMacDownload={handleMacDownloadClick}
                    onInstallerDownload={() => triggerDownload()}
                    onCheckoutLikely={() => void loadRazorpayScript()}
                    checkoutLoading={isCheckoutLoading}
                />
            </div>

            <AuthGateModal
                isOpen={isAuthModalOpen}
                intent={authIntent}
                onClose={() => setIsAuthModalOpen(false)}
                onSignIn={startGoogleSignIn}
                isSigningIn={isSigningIn}
                error={authError}
            />

            <TrialKeyModal
                isOpen={isTrialModalOpen}
                trialKey={trialKey}
                onCopy={handleCopyTrialKey}
                onDone={downloadAfterTrialKey}
                onClose={() => setIsTrialModalOpen(false)}
                isCopied={isKeyCopied}
            />

            <MacComingSoonModal isOpen={isMacModalOpen} onClose={() => setIsMacModalOpen(false)} />

            <PaymentSupportModal isOpen={isPaymentModalOpen} onClose={() => setIsPaymentModalOpen(false)} />

            <PaidLicenseModal
                isOpen={isPaidLicenseModalOpen}
                plan={paidLicensePlan}
                licenseKey={paidLicenseKey}
                isCopied={isPaidLicenseCopied}
                onCopy={handleCopyPaidLicenseKey}
                onDownload={() => triggerDownload()}
                onClose={() => setIsPaidLicenseModalOpen(false)}
            />

            <PendingLicenseModal
                isOpen={isPendingLicenseOpen}
                isRecovering={isRecoveringLicense}
                reference={pendingLicense?.reference || ''}
                onDownload={() => triggerDownload()}
                onClose={() => setIsPendingLicenseOpen(false)}
            />
            <InstallGuideModal release={installGuide} onClose={() => setInstallGuide(null)} />
            {isCheckoutLoading && <CheckoutStatus />}
        </div>
    );
}
