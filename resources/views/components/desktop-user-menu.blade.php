@props(['course' => null])

@php
    $user = auth()->user();
    $mayTryRoles = $course && $user->can('switchRole', $course);
    [$own, $settings] = collect(\App\Support\Navigation::userMenu($user))->partition(fn (array $item) => $item['order'] < 100);
@endphp

<flux:dropdown position="bottom" align="end" class="shrink-0">
    <button type="button" class="flex h-10 items-center gap-2 rounded-sm px-1 hover:bg-sunk-strong" aria-label="{{ __('User menu for :name', ['name' => $user->name]) }}" data-test="sidebar-menu-button">
        <x-avatar :$user />
        <span class="max-w-28 truncate max-lg:hidden" aria-hidden="true">{{ Str::before($user->name, ' ') }}</span>
        <flux:icon.chevron-down variant="micro" class="max-md:hidden" aria-hidden="true" />
    </button>

    <flux:menu class="min-w-56">
        @foreach ([$own, $settings] as $group)
            @foreach ($group as $item)
                <flux:menu.item :href="route($item['route'])" wire:navigate>{{ __($item['label']) }}</flux:menu.item>
            @endforeach
            @if ($loop->last && $mayTryRoles)
                @if (\App\People\RoleSwitch::current($user, $course))
                    <form method="POST" action="{{ route('courses.switch-role.reset', $course) }}" class="w-full">
                        @csrf
                        <flux:menu.item as="button" type="submit" class="w-full cursor-pointer">{{ __('Return to my normal role') }}</flux:menu.item>
                    </form>
                @else
                    <flux:menu.item :href="route('courses.switch-role', $course)" wire:navigate>{{ __('Switch role to...') }}</flux:menu.item>
                @endif
            @endif
            @if ($group->isNotEmpty() || ($loop->last && $mayTryRoles))
                <flux:menu.separator />
            @endif
        @endforeach
        <form method="POST" action="{{ route('logout') }}" class="w-full">
            @csrf
            <flux:menu.item as="button" type="submit" class="w-full cursor-pointer" data-test="logout-button">{{ __('Log out') }}</flux:menu.item>
        </form>
    </flux:menu>
</flux:dropdown>
