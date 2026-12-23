<?php

namespace App\Livewire\Settings;

use App\Concerns\PasswordValidationRules;
use App\Concerns\ProfileValidationRules;
use App\Models\User;
use App\Notifications\Profile\EmailChanged;
use App\Personal\Avatar;
use App\Personal\Tags;
use App\Settings\Countries;
use App\Settings\EmailDomains;
use App\Settings\Settings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Always edits the signed-in person, so there is no id to tamper with. */
#[Title('Edit profile')]
class Profile extends Component
{
    use PasswordValidationRules, ProfileValidationRules, WithFileUploads;

    public string $name = '';

    public string $email = '';

    /** Only needed to change the email address, because that address can reset the password. */
    public string $current_password = '';

    public string $email_visibility = 'course';

    public ?string $city = '';

    public ?string $country = '';

    /** Empty means the site's timezone. */
    public string $timezone = '';

    public ?string $description = '';

    /** A new picture waiting to be saved. */
    public $picture = null;

    public bool $remove_picture = false;

    public ?string $avatar_description = '';

    /** Separated by commas. */
    public ?string $interests = '';

    public ?string $web_page = '';

    public ?string $phone = '';

    public bool $email_notifications = true;

    public function mount(): void
    {
        $user = Auth::user();

        $this->fill([
            'name' => $user->name,
            'email' => $user->email,
            'email_visibility' => $user->email_visibility,
            'city' => (string) $user->city,
            'country' => (string) $user->country,
            'timezone' => (string) $user->timezone,
            'description' => (string) $user->description,
            'avatar_description' => (string) $user->avatar_description,
            'interests' => implode(', ', $user->interests ?? []),
            'web_page' => (string) $user->web_page,
            'phone' => (string) $user->phone,
            'email_notifications' => $user->email_notifications,
        ]);
    }

    public function updateProfileInformation(): void
    {
        $user = Auth::user();
        Gate::authorize('update', $user);

        $this->email = Str::lower(trim($this->email));
        $oldEmail = $user->email;
        $emailChanged = $this->email !== $oldEmail;

        try {
            if ($emailChanged) {
                // Before validating, so it also limits guessing the password and which addresses have an account.
                $this->limitTries();
            }

            $rules = $this->profileRules($user->id);

            if ($emailChanged) {
                $rules['email'][] = new EmailDomains;
            }

            $valid = $this->validate([
                ...$rules,
                'email_visibility' => ['required', Rule::in(['hidden', 'course', 'everyone'])],
                'city' => ['nullable', 'string', 'max:120'],
                'country' => ['nullable', Rule::in(array_keys(Countries::all()))],
                'timezone' => ['nullable', 'timezone:all'],
                'description' => ['nullable', 'string', 'max:2000'],
                'picture' => ['nullable', 'image', 'mimes:jpg,jpeg,png,webp', 'max:'.Settings::get('max_upload_mb') * 1024],
                'remove_picture' => ['boolean'],
                'avatar_description' => ['nullable', 'string', 'max:200'],
                'interests' => ['nullable', 'string', 'max:500'],
                'web_page' => ['nullable', 'url:http,https', 'max:255'],
                'phone' => ['nullable', 'string', 'max:30', 'regex:/^[0-9 +().\/-]+$/'],
                'email_notifications' => ['boolean'],
                ...($emailChanged ? ['current_password' => $this->currentPasswordRules()] : []),
            ], ['phone.regex' => __('Use digits, spaces and + ( ) . / - only.')]);
        } finally {
            $this->reset('current_password');
        }

        if ($valid['picture'] ?? null) {
            Avatar::store($user, $this->picture);
        } elseif ($valid['remove_picture']) {
            Avatar::remove($user);
        }

        $user->forceFill([
            'name' => $valid['name'],
            'email' => $valid['email'],
            'email_visibility' => $valid['email_visibility'],
            'city' => $valid['city'] ?: null,
            'country' => $valid['country'] ?: null,
            ...(Settings::get('force_timezone') ? [] : ['timezone' => $valid['timezone'] ?: null]),
            'description' => $valid['description'] ?: null,
            'avatar_description' => $user->avatar_file_id && $valid['avatar_description'] ? $valid['avatar_description'] : null,
            'interests' => Tags::parse($valid['interests']) ?: null,
            'web_page' => $valid['web_page'] ?: null,
            'phone' => $valid['phone'] ?: null,
            'email_notifications' => $valid['email_notifications'],
        ]);

        if ($emailChanged) {
            $user->email_verified_at = null;
        }

        $user->save();
        $this->reset('picture', 'remove_picture');

        if ($emailChanged) {
            $this->emailChanged($user, $oldEmail);
        }

        Flux::toast(variant: 'success', text: $emailChanged
            ? __('Saved. Open the link we sent to your new address to confirm it.')
            : __('Saved.'));
    }

    public function resendVerificationNotification(): void
    {
        $user = Auth::user();

        if (! $user->hasVerifiedEmail()) {
            $this->limitTries();
            $user->sendEmailVerificationNotification();
        }

        Flux::toast(text: __('We sent a new link to your email address.'));
    }

    private function emailChanged(User $user, string $oldEmail): void
    {
        // A reset link sent to the old address must stop working.
        DB::table('password_reset_tokens')->where('email', $oldEmail)->delete();

        Notification::route('mail', $oldEmail)->notify(new EmailChanged);
        $user->sendEmailVerificationNotification();
    }

    /** The same limit as Fortify's own route for sending the link again. */
    private function limitTries(): void
    {
        if (RateLimiter::hit('verify-mail:'.Auth::id()) > 6) {
            throw ValidationException::withMessages(['email' => __('Too many tries. Wait a minute, then try again.')]);
        }
    }

    public function render(): View
    {
        return view('livewire.settings.profile', [
            'user' => Auth::user(),
            'unverified' => ! Auth::user()->hasVerifiedEmail(),
            'timezones' => timezone_identifiers_list(),
            'countries' => Countries::all(),
        ]);
    }
}
