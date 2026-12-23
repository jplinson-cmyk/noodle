<div>
    @include('livewire.activities.header', ['heading' => __('Templates')])

    <x-card class="mb-6">
        <form wire:submit="save" class="space-y-4">
            <h3 class="text-xl/6 font-bold">{{ __('Save these questions as a template') }}</h3>
            <flux:input wire:model="title" :label="__('Name')" maxlength="200" required />
            @if ($managesSite)
                <flux:checkbox wire:model="everywhere" :label="__('Every course can use it')" />
            @endif
            <flux:button type="submit" variant="primary">{{ __('Save as template') }}</flux:button>
        </form>
    </x-card>

    @if ($templates->isEmpty())
        <x-empty-state icon="document-duplicate" :title="__('No templates yet')" />
    @else
        <x-table :aria-label="__('Templates')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Available in') }}</th>
                <th scope="col">{{ __('Questions') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($templates as $template)
                <tr wire:key="template-{{ $template->id }}">
                    <th scope="row">{{ $template->title }}</th>
                    <td>{{ $template->course_id ? __('This course') : __('Every course') }}</td>
                    <td>{{ collect($template->items)->whereIn('type', App\Feedback\Questions::ASKED)->count() }}</td>
                    <td>
                        <div class="flex flex-wrap gap-2">
                            <flux:button size="sm" wire:click="useTemplate({{ $template->id }}, false)" :aria-label="__('Add the questions of :title after the ones here', ['title' => $template->title])">{{ __('Add to the end') }}</flux:button>
                            <flux:button size="sm" wire:click="useTemplate({{ $template->id }}, true)" wire:confirm="{{ $answered ? __('People have already answered. Replace every question? Their answers then disappear from the analysis, the responses and the export.') : __('Replace every question in this survey?') }}" :aria-label="__('Replace the questions here with :title', ['title' => $template->title])">{{ __('Replace') }}</flux:button>
                            @if ($template->course_id || $managesSite)
                                <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $template->id }})" wire:confirm="{{ __('Delete this template? Surveys made from it stay as they are.') }}" :aria-label="__('Delete :title', ['title' => $template->title])" />
                            @endif
                        </div>
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif
</div>
