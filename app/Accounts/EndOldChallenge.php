<?php

namespace App\Accounts;

use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

/** A log in that waits for its two-step code ends when the password it started with is changed, or two-step sign-in is reset. */
class EndOldChallenge
{
    public static function remember(User $user): void
    {
        session(['login.password' => self::mark($user)]);
    }

    public function handle(Request $request, Closure $next): Response
    {
        $user = User::find($request->session()->get('login.id'));

        if ($user && ($request->session()->get('login.password') !== self::mark($user) || ! $user->hasEnabledTwoFactorAuthentication())) {
            $request->session()->forget('login');

            return redirect()->route('login')->withErrors(['email' => __('The way to log in to this account was changed. Log in again.')]);
        }

        // Authenticator apps show the code as "123 456".
        if (is_string($code = $request->input('code'))) {
            $request->merge(['code' => preg_replace('/\s+/', '', $code)]);
        }

        return $next($request);
    }

    /** What AuthenticateSession keeps for the people who are logged in. */
    private static function mark(User $user): string
    {
        return Auth::guard('web')->hashPasswordForCookie($user->password);
    }
}
