{{-- Include on every page, above the content: @includeIf('livewire.admin.server.notice') --}}
@use(App\Modules\AdminCourses\Maintenance)
@if ($at = Maintenance::announced())
    <x-alert tone="warning" class="mb-4">{{ __('Maintenance is planned for') }} <x-datetime :value="$at" />. {{ __('Save your work before then.') }}</x-alert>
@elseif (Maintenance::closed() && auth()->user()?->isAdmin())
    <x-alert tone="warning" class="mb-4">{{ __('Maintenance mode is on. Only administrators can use the site.') }}</x-alert>
@endif
