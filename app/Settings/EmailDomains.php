<?php

namespace App\Settings;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Support\Str;

/** Which email addresses may get an account. Use as a rule: ['email', new EmailDomains]. */
class EmailDomains implements ValidationRule
{
    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! self::allows((string) $value)) {
            $fail(__('Addresses at this email domain cannot be used on this site.'));
        }
    }

    /** "school.org" also covers "mail.school.org". */
    public static function allows(string $email): bool
    {
        $domain = Str::lower(Str::afterLast($email, '@'));
        $in = fn (string $key): bool => collect(self::parse(Settings::get($key)))
            ->contains(fn (string $listed) => $domain === $listed || str_ends_with($domain, ".{$listed}"));

        return (self::parse(Settings::get('allowed_email_domains')) === [] || $in('allowed_email_domains'))
            && ! $in('denied_email_domains');
    }

    /** @return list<string> */
    public static function parse(?string $list): array
    {
        return array_values(array_unique(array_filter(array_map(
            fn (string $domain) => ltrim($domain, '@.'),
            preg_split('/[\s,;]+/', Str::lower((string) $list)),
        ))));
    }
}
