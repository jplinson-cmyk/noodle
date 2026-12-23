<?php

namespace App\Accounts;

use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

/** Sends a signed-in person to what they must do before using the site. Public pages stay open. */
class EnsureAccountReady
{
    private const OPEN = ['policies.*', 'logout', 'password.confirm*', 'verification.*'];

    /** An open page can ask for news twice a second, so its updates rely on the last full check for this many seconds. */
    private const TRUSTED = 60;

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        // The page that confirms the email address comes first and looks after itself. Not for who must choose a new password:
        // a stranger with the old one could put another address on the account.
        if (! $user instanceof User || (! $user->hasVerifiedEmail() && ! $user->must_change_password)
            || $request->routeIs(...self::OPEN)
            || ! in_array('auth', $request->route()?->gatherMiddleware() ?? [], true)) {
            return $next($request);
        }

        [$checkedFor, $checkedAt] = session('account_ready', [null, 0]);

        if (! $user->must_change_password && $request->hasHeader('X-Livewire')
            && $checkedFor === $user->id && $checkedAt >= now()->timestamp - self::TRUSTED) {
            return $next($request);
        }

        $step = self::nextStep($user);

        if ($step === null) {
            session(['account_ready' => [$user->id, now()->timestamp]]);

            return $next($request);
        }

        // Somebody who still has to show who they are gets the page for that. The others may also look after their account and data.
        if ($request->routeIs(self::proof($user) ?? 'account.*')) {
            return $next($request);
        }

        abort_if($request->expectsJson(), 403, __('Finish setting up your account first.'));

        return redirect()->guest(route($step));
    }

    /** The page where somebody still has to show who they are. Until then the site shows nothing of theirs. */
    public static function proof(User $user): ?string
    {
        return match (true) {
            (bool) $user->must_change_password => 'account.password',
            TwoStep::requiredFor($user) && ! $user->hasEnabledTwoFactorAuthentication() => 'account.two-step',
            default => null,
        };
    }

    /** For the bell and the messages: they are in the top bar of pages that stay open too. */
    public static function demandProof(): void
    {
        $step = Auth::user() ? self::proof(Auth::user()) : null;

        if ($step !== null) {
            abort(redirect()->guest(route($step)));
        }
    }

    private static function nextStep(User $user): ?string
    {
        return self::proof($user) ?? match (true) {
            SitePolicies::blocks($user) => 'policies.agree',
            CustomFields::missingFor($user) => 'account.details',
            default => null,
        };
    }
}
