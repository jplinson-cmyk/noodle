<?php

namespace App\Livewire\Notifications;

use App\Enums\CourseRole;
use App\Notifications\Registry;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Component;

/** One switch for each kind of notice and each channel. Every switch saves at once. */
#[Title('Notification preferences')]
class NotificationPreferences extends Component
{
    public bool $disabled = false;

    public bool $email = true;

    /** @var array<string, array<string, bool>> keyed by the kind, with an underscore for each dot, then by channel */
    public array $chosen = [];

    public function mount(): void
    {
        $user = Auth::user();
        $this->disabled = (bool) Preferences::get($user, 'notify.disabled', false);
        $this->email = $user->email_notifications;

        foreach (Registry::types() as $key => $type) {
            foreach (['web', 'mail'] as $channel) {
                if ($type[$channel] !== null) {
                    $this->chosen[self::slug($key)][$channel] = Registry::chosen($user, $key, $channel);
                }
            }
        }
    }

    public function updatedDisabled(bool $on): void
    {
        Preferences::set(Auth::user(), 'notify.disabled', $on);
        $this->saved();
    }

    public function updatedEmail(bool $on): void
    {
        Auth::user()->forceFill(['email_notifications' => $on])->save();
        $this->saved();
    }

    /** $path is slug.channel. Only pairs that exist are stored, whatever the browser sends. */
    public function updatedChosen(mixed $on, string $path): void
    {
        [$slug, $channel] = explode('.', $path) + [1 => ''];
        $type = collect(Registry::types())->first(fn (array $type) => self::slug($type['key']) === $slug);
        abort_unless($type && in_array($channel, ['web', 'mail'], true) && $type[$channel] !== null, 404);

        Preferences::set(Auth::user(), "notify.{$type['key']}.{$channel}", (bool) $on);
        $this->saved();
    }

    public function render(): View
    {
        $user = Auth::user();
        $staff = $user->managesSite() || $user->enrolments()->whereNot('role', CourseRole::Student)->exists();

        return view('livewire.notifications.notification-preferences', [
            'groups' => collect(Registry::types())->reject(fn (array $type) => $type['staff'] && ! $staff)->groupBy('group'),
        ]);
    }

    public static function slug(string $key): string
    {
        return str_replace('.', '_', $key);
    }

    private function saved(): void
    {
        Flux::toast(variant: 'success', text: __('Changes saved'));
    }
}
