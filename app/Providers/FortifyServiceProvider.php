<?php

namespace App\Providers;

use App\Actions\Fortify\CreateNewUser;
use App\Actions\Fortify\ResetUserPassword;
use App\Concerns\PasswordValidationRules;
use App\Models\User;
use Illuminate\Auth\Middleware\RequirePassword;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;
use Laravel\Fortify\Contracts;
use Laravel\Fortify\Fortify;
use Laravel\Fortify\Http\Responses\FailedPasswordResetResponse;
use Laravel\Fortify\Http\Responses\SuccessfulPasswordResetLinkRequestResponse;
use Livewire\Livewire;

class FortifyServiceProvider extends ServiceProvider
{
    use PasswordValidationRules;

    /**
     * Register any application services.
     */
    public function register(): void
    {
        // The answer never shows whether an email address has an account.
        $sent = fn () => new SuccessfulPasswordResetLinkRequestResponse(__('If that email address has an account, we have sent it a link.'));

        $this->app->bind(Contracts\SuccessfulPasswordResetLinkRequestResponse::class, $sent);
        $this->app->bind(Contracts\FailedPasswordResetLinkRequestResponse::class, $sent);
        $this->app->bind(Contracts\FailedPasswordResetResponse::class, fn () => new FailedPasswordResetResponse(Password::INVALID_TOKEN));
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->configureActions();
        $this->configureViews();
        $this->configureRateLimiting();
        $this->configurePasswordConfirmation();
    }

    /**
     * Require a recent password confirmation for Livewire requests from pages that require one.
     */
    private function configurePasswordConfirmation(): void
    {
        Livewire::addPersistentMiddleware([
            RequirePassword::class,
        ]);
    }

    /**
     * Configure Fortify actions.
     */
    private function configureActions(): void
    {
        Fortify::resetUserPasswordsUsing(ResetUserPassword::class);
        Fortify::createUsersUsing(CreateNewUser::class);
        // With the count of wrong passwords that the forms on the site use.
        Fortify::confirmPasswordsUsing(fn (User $user, ?string $password) => (bool) Validator::validate(['password' => $password], ['password' => $this->currentPasswordRules()]));
    }

    /**
     * Configure Fortify views.
     */
    private function configureViews(): void
    {
        Fortify::loginView(fn () => view('livewire.auth.login'));
        Fortify::verifyEmailView(fn () => view('livewire.auth.verify-email'));
        Fortify::confirmPasswordView(fn () => view('livewire.auth.confirm-password'));
        Fortify::registerView(fn () => view('livewire.auth.register'));
        Fortify::resetPasswordView(fn () => view('livewire.auth.reset-password'));
        Fortify::requestPasswordResetLinkView(fn () => view('livewire.auth.forgot-password'));
    }

    /**
     * Configure rate limiting.
     */
    private function configureRateLimiting(): void
    {
        RateLimiter::for('two-factor', function (Request $request) {
            return Limit::perMinute(5)->by($request->session()->get('login.id'));
        });

        RateLimiter::for('login', function (Request $request) {
            $throttleKey = Str::transliterate(Str::lower($request->input(Fortify::username())).'|'.$request->ip());

            return Limit::perMinute(5)->by($throttleKey);
        });

        // Asking for a password link sends email, whoever asks (the route is in routes/modules/admin-people.php).
        // shortcut: 60 an hour for one network, as for new accounts. Make it a setting when larger groups forget theirs together.
        RateLimiter::for('password-link', fn (Request $request) => [
            Limit::perHour(5)->by(Str::lower((string) json_encode($request->input(Fortify::email()))).'|'.$request->ip()),
            Limit::perHour(60)->by($request->ip()),
        ]);
    }
}
