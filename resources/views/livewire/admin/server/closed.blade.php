{{-- What everyone but administrators sees during maintenance. Sent by App\Modules\AdminCourses\Maintenance. --}}
<x-layouts::auth :title="__('Back soon')">
    <div class="flex flex-col gap-6">
        <h1 class="text-2xl font-bold">{{ __('Back soon') }}</h1>
        <div class="reading">{{ $message }}</div>
        @auth
            <form method="POST" action="{{ route('logout') }}">
                @csrf
                <flux:button type="submit" class="w-full">{{ __('Log out') }}</flux:button>
            </form>
        @else
            <a href="{{ route('login') }}" class="text-accent-content underline">{{ __('Log in as an administrator') }}</a>
        @endauth
    </div>
</x-layouts::auth>
