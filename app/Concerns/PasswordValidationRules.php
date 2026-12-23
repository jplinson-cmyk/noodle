<?php

namespace App\Concerns;

use App\Settings\Settings;
use Closure;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rules\Password;

trait PasswordValidationRules
{
    /**
     * Get the validation rules used to validate passwords.
     *
     * @return array<int, Password|ValidationRule|array<mixed>|string>
     */
    protected function passwordRules(): array
    {
        return ['required', 'string', Password::default(), 'confirmed'];
    }

    /**
     * Get the validation rules used to validate the current password. Wrong ones count as on the log in page, so
     * whoever finds a browser signed in cannot use it to guess the password.
     *
     * @return array<int, Closure|string>
     */
    protected function currentPasswordRules(): array
    {
        return ['bail', 'required', 'string', function (string $attribute, string $value, Closure $fail): void {
            $key = 'current-password:'.Auth::id();

            if (RateLimiter::tooManyAttempts($key, (int) Settings::get('lockout_attempts'))) {
                $fail(__('Too many tries. Wait :count minutes, then try again.', ['count' => (int) ceil(RateLimiter::availableIn($key) / 60)]));
            } elseif (Hash::check($value, Auth::user()->password)) {
                RateLimiter::clear($key);
            } else {
                RateLimiter::hit($key, 60 * (int) Settings::get('lockout_minutes'));
            }
        }, 'current_password'];
    }
}
