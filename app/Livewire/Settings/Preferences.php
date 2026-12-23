<?php

namespace App\Livewire\Settings;

use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Links to every page where a person changes something about themselves. */
#[Title('Preferences')]
class Preferences extends Component
{
    public function render(): View
    {
        $user = Auth::user();

        // Some pages belong to other modules, so a link shows only when its page exists.
        $links = fn (array $routes) => collect($routes)
            ->filter(fn (string $label, string $route) => Route::has($route))
            ->map(fn (string $label, string $route) => ['label' => $label, 'url' => route($route)])
            ->values();

        return view('livewire.settings.preferences', [
            'title' => __('Preferences'),
            'groups' => array_filter([
                __('User account') => $links([
                    'profile.edit' => __('Edit profile'),
                    'security.edit' => __('Change password'),
                    'account.two-step' => __('Two-step sign-in'),
                    'account.details' => __('More details'),
                    'user.sessions' => __('Browser sessions'),
                    'preferences.forum' => __('Forum preferences'),
                    'preferences.calendar' => __('Calendar preferences'),
                    'preferences.messaging' => __('Message preferences'),
                    'preferences.notifications' => __('Notification preferences'),
                    'appearance.edit' => __('Light or dark'),
                ]),
                __('Privacy and policies') => $links(['account.data' => __('Your data'), 'policies.index' => __('Site policies')]),
                __('Badges') => $links(['badges.mine' => __('Manage badges')]),
                __('Roles') => $user->isAdmin()
                    ? collect([['label' => __("This user's role assignments"), 'url' => route('admin.users.edit', $user)]])
                    : collect(),
            ], fn ($items) => $items->isNotEmpty()),
        ]);
    }
}
