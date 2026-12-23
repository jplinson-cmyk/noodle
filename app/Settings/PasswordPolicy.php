<?php

namespace App\Settings;

use Closure;
use Illuminate\Validation\Rules\Password;

/** The site's password rules. Every screen that sets a password gets them through Password::default(). */
final class PasswordPolicy
{
    /** On a developer's machine nothing is enforced until an admin saves a rule, so test accounts stay easy. */
    public static function rule(): ?Password
    {
        $saved = collect(['password_min_length', 'password_require_mixed', 'password_check_breached'])
            ->contains(fn (string $key) => Settings::stored($key));

        if (! $saved && ! app()->isProduction()) {
            return null;
        }

        // Bcrypt ignores everything after 72 bytes, so a longer one would let in people who know only its start.
        $rule = Password::min(max(8, (int) Settings::get('password_min_length')))
            ->rules(fn (string $attribute, mixed $value, Closure $fail) => strlen((string) $value) > 72
                ? $fail(__('Use a shorter password: at most 72 characters, or fewer with accents and other special letters.')) : null);

        if (Settings::get('password_require_mixed')) {
            $rule->mixedCase()->letters()->numbers()->symbols();
        }

        return Settings::get('password_check_breached') ? $rule->uncompromised() : $rule;
    }
}
