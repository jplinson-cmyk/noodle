<?php

namespace App\Providers;

use App\Audit\Audit;
use App\Models\Setting;
use App\Models\User;
use App\Settings\Settings;
use App\Support\PostgresConnection;
use Carbon\CarbonImmutable;
use Closure;
use Flux\Flux;
use Illuminate\Auth\Events\Failed;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Connection;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Mail\Events\MessageSending;
use Illuminate\Mail\Markdown;
use Illuminate\Notifications\Events\NotificationSending;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Validation\Rules\Password;
use Laravel\Fortify\Events\TwoFactorAuthenticationFailed;
use Livewire\Livewire;
use Throwable;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->scoped('noodle.settings', fn (): array => Setting::pluck('value', 'key')->all());

        // A failed query goes to the log, but what people typed and the hash of a password must not go with it.
        config(['database.connections.'.config('database.default').'.mask_bindings_in_exception_messages' => true]);
        Connection::resolverFor('pgsql', fn (mixed ...$with) => new PostgresConnection(...$with));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->configureDefaults();

        // PHP for Windows comes without a list of trusted certificates, so every https address failed. This uses Windows' own list.
        Http::globalOptions(['curl' => [CURLOPT_SSL_OPTIONS => CURLSSLOPT_NATIVE_CA]]);

        // Course titles and names people typed stay plain text in emails instead of becoming links.
        Markdown::withSecuredEncoding();

        Gate::define('manage-settings', fn (User $user): bool => $user->isAdmin());
        Gate::define('view-audit-log', fn (User $user): bool => $user->isAdmin());

        Event::listen(Login::class, function (Login $event): void {
            Audit::log('user.login', $event->user instanceof User ? $event->user : null);
        });
        // Without an account it is about nobody, and what was typed stays out: it may be somebody's password.
        Event::listen(Failed::class, fn (Failed $event) => Audit::log('user.login_failed', $event->user instanceof User ? $event->user : null));
        Event::listen(TwoFactorAuthenticationFailed::class, fn (TwoFactorAuthenticationFailed $event) => Audit::log('user.two_step_failed', $event->user));
        Event::listen(PasswordReset::class, fn (PasswordReset $event) => $event->user instanceof User ? Audit::log('user.password_reset', $event->user) : null);

        // Every file made for one person counts, from a page or from a button. A teacher saves the work of one assignment after another.
        RateLimiter::for('download', fn () => Limit::perMinute(30)->by((string) Auth::id()));
        Livewire::listen('exception', function (mixed $component, Throwable $e, Closure $handled): void {
            if ($e instanceof ThrottleRequestsException) {
                Flux::toast(variant: 'danger', text: __('That was a lot of files in a short time. Wait a minute, then try again.'));
                $handled();
            }
        });

        User::updated(function (User $user): void {
            // Signing in can hash the same password again, but nobody is signed in yet at that moment, so that does not count.
            if ($user->wasChanged('password') && Auth::user()?->is($user)) {
                Audit::log('user.password_changed', $user);
            }

            if ($user->wasChanged('email') && ! $user->wasChanged('erased_at')) {
                Audit::log('user.email_changed', $user);
            }
        });

        // Mail takes the site name from config, which cannot see a setting changed by an admin.
        Event::listen(NotificationSending::class, function (): void {
            $name = Settings::get('site_name');

            // A queue worker keeps its mailer, sender name included. Rebuild it only on a change, to keep the mail connection.
            if (config('mail.from.name') !== $name) {
                app('mail.manager')->forgetMailers();
            }

            config(['app.name' => $name, 'mail.from.name' => $name]);
        });

        // A picture in a post would tell its owner who opened the email, and when. Our own emails have no pictures.
        Event::listen(MessageSending::class, function (MessageSending $event): void {
            if (is_string($html = $event->message->getHtmlBody())) {
                $event->message->html(preg_replace('/<img\b[^>]*?(?:\balt="([^"]*)"[^>]*)?>/i', '$1', $html));
            }
        });
    }

    /**
     * Configure default behaviors for production-ready applications.
     */
    protected function configureDefaults(): void
    {
        Date::use(CarbonImmutable::class);

        DB::prohibitDestructiveCommands(
            app()->isProduction(),
        );

        Password::defaults(fn (): ?Password => app()->isProduction()
            ? Password::min(12)
                ->mixedCase()
                ->letters()
                ->numbers()
                ->symbols()
                ->uncompromised()
            : null,
        );
    }
}
