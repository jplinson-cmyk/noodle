<?php

namespace App\Settings;

use App\Models\AuditEvent;
use App\Models\User;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Routing\Events\RouteMatched;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Fortify\Fortify;

/** Puts settings where the framework reads them. Called once per application, from app/Modules/AdminSite/register.php. */
final class ApplySettings
{
    /** shortcut: one number for every site, room for a school where many people mistype. Make it a setting when that is too few. */
    private const WRONG_FROM_ONE_ADDRESS = 300;

    public static function register(): void
    {
        // Before the session starts, because the session and the log in redirect read config.
        Event::listen(RouteMatched::class, function (RouteMatched $event): void {
            if (in_array('web', $event->route->gatherMiddleware(), true)) {
                config([
                    'session.lifetime' => (int) Settings::get('session_timeout_minutes'),
                    'fortify.home' => route(self::homeRoute(), absolute: false),
                ]);
            }
        });

        $person = fn (string $email, ?string $ip) => Str::transliterate(Str::lower($email).'|'.$ip);
        $limit = fn (string $by) => Limit::perMinutes((int) Settings::get('lockout_minutes'), (int) Settings::get('lockout_attempts'))->by($by);

        // After FortifyServiceProvider, which sets fixed limits under the same names.
        app()->booted(function () use ($limit, $person): void {
            RateLimiter::for('login', function (Request $request) use ($limit, $person): array {
                $email = is_string($typed = $request->input(Fortify::username())) ? $typed : '';

                return [$limit($person($email, $request->ip())), ...self::strangerLimits(Str::lower(trim($email)), $request->ip())];
            });
            // The person whose password was right, wherever the codes come from.
            RateLimiter::for('two-factor', fn (Request $request) => $limit((string) $request->session()->get('login.id')));
        });

        // Only tries that failed count: the middleware counts every log in, under these keys.
        Event::listen(Login::class, function (Login $event) use ($person): void {
            RateLimiter::clear(md5('login'.$person((string) $event->user->email, request()->ip())));
            RateLimiter::clear(md5('two-factor'.$event->user->getAuthIdentifier()));
        });
        // The wrong tries were for the password from before the emailed link.
        Event::listen(PasswordReset::class, function (PasswordReset $event) use ($person): void {
            RateLimiter::clear(md5('loginaccount|'.$event->user->email));
            RateLimiter::clear(md5('login'.$person((string) $event->user->email, request()->ip())));
        });

        User::creating(function (User $user): void {
            // The model already starts at true, so a site that wants false overrides it. No form asks for it at sign-up.
            $user->email_notifications = $user->email_notifications && Settings::get('default_email_notifications');
            $user->country ??= Settings::get('default_country');
            $user->city ??= Settings::get('default_city');
        });
    }

    /**
     * The limit above starts again for every address on the internet and for every account. These two count the wrong tries
     * for one account from everywhere, and from one address for all accounts. They leave out people who logged in from
     * this address before, so nobody can lock others out by trying wrong passwords.
     *
     * @return list<Limit>
     */
    private static function strangerLimits(string $email, ?string $ip): array
    {
        $known = AuditEvent::where('name', 'user.login')->where('ip_address', $ip)
            ->whereIn('user_id', User::where('email', $email)->select('id'))->exists();
        $wrong = fn ($response) => ($response->exception ?? null) instanceof ValidationException;

        return $known ? [] : [
            Limit::perHour(100)->by('account|'.$email)->after($wrong),
            Limit::perHour(self::WRONG_FROM_ONE_ADDRESS)->by('address|'.$ip)->after($wrong),
        ];
    }

    /** The route people reach after they log in. */
    public static function homeRoute(): string
    {
        return match (true) {
            Settings::get('default_home') === 'site' => 'home',
            Settings::get('default_home') === 'courses' && Settings::get('my_courses_enabled') && Route::has('my.courses') => 'my.courses',
            default => 'dashboard',
        };
    }
}
