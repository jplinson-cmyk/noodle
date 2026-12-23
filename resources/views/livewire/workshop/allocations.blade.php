<div>
    @include('livewire.workshop.header', ['here' => __('Submissions allocation')])

    <div class="space-y-6">
        <h2 class="text-xl font-bold text-ink">{{ __('Submissions allocation') }}</h2>

        @if ($reachesAll)
            <flux:radio.group wire:model.live="method" :label="__('Way of allocating')">
                @foreach (App\Livewire\Workshop\Allocations::METHODS as $key => $name)
                    <flux:radio :value="$key" :label="__($name)" />
                @endforeach
            </flux:radio.group>
        @endif

        @if ($method !== 'manual')
            <x-card>
                <form wire:submit="{{ $method === 'scheduled' ? 'schedule' : 'allocateAtRandom' }}" class="space-y-6">
                    @if ($method === 'scheduled')
                        <div class="space-y-2">
                            <flux:checkbox wire:model="scheduled" :label="__('Allocate at random when the submission phase ends')" />
                            <p class="text-sm text-muted">
                                @if ($activity->due_at)
                                    {{ __('Submissions deadline:') }} <x-datetime :value="$activity->due_at" />
                                @else
                                    {{ __('This needs a due date for submissions.') }}
                                @endif
                            </p>
                            @if ($outcome)
                                <x-alert tone="success">{{ __('This has run.') }} {{ $outcome }} {{ __('Save again to let it run once more.') }}</x-alert>
                            @endif
                        </div>
                    @endif

                    <div class="flex flex-wrap items-start gap-4">
                        <flux:input type="number" min="1" max="30" class="w-32" wire:model="options.count" :label="__('Number of reviews')" />
                        <flux:select wire:model="options.per" :label="__('For each')" class="w-48">
                            <flux:select.option value="submission">{{ __('Submission') }}</flux:select.option>
                            <flux:select.option value="reviewer">{{ __('Assessor') }}</flux:select.option>
                        </flux:select>
                    </div>
                    @if ($groupMode === 'separate')
                        <p class="text-muted">{{ __('Students only assess the work of people in their own group.') }}</p>
                    @elseif ($groupMode === 'visible')
                        <flux:checkbox wire:model="options.other_groups" :label="__('Do not let people assess someone in their own group')" />
                    @endif
                    <flux:checkbox wire:model="options.replace" :label="__('Remove current allocations first')" :description="__('Assessments that are already done stay.')" />
                    <flux:checkbox wire:model="options.without_submission" :label="__('Students can assess without having handed in anything')" />
                    @if ($workshop->self_assessment)
                        <flux:checkbox wire:model="options.self" :label="__('Add self-assessments')" />
                    @endif
                    <flux:button type="submit" variant="primary">{{ $method === 'scheduled' ? __('Save changes') : __('Allocate now') }}</flux:button>
                </form>
            </x-card>
        @else
            <x-card>
                @if ($authors->isEmpty())
                    <p class="text-muted">{{ __('Nobody has handed in work yet, so there is nothing to allocate.') }}</p>
                @else
                    <form wire:submit="allocate" class="flex flex-wrap items-start gap-4">
                        <div class="min-w-0 flex-1 basis-56">
                            <flux:select wire:model="author" :label="__('Work of')">
                                <flux:select.option value="">{{ __('Choose a person') }}</flux:select.option>
                                @foreach ($authors as $submission)
                                    <flux:select.option :value="$submission->id">{{ $submission->user->name }}</flux:select.option>
                                @endforeach
                            </flux:select>
                        </div>
                        <div class="min-w-0 flex-1 basis-56">
                            <flux:select wire:model="reviewer" :label="__('Is assessed by')">
                                <flux:select.option value="">{{ __('Choose a person') }}</flux:select.option>
                                @foreach ($reviewers as $person)
                                    <flux:select.option :value="$person->id">{{ $person->name }}</flux:select.option>
                                @endforeach
                            </flux:select>
                        </div>
                        <flux:button type="submit" variant="primary" class="sm:mt-7">{{ __('Add') }}</flux:button>
                    </form>
                @endif
            </x-card>

            @include('livewire.groups.picker', ['activity' => $activity])

            @if ($students->isEmpty())
                <x-empty-state icon="users" :title="__('No students here yet')" />
            @else
                <x-table :aria-label="__('Allocations')">
                    <x-slot:head>
                        <th scope="col">{{ __('Participant') }}</th>
                        <th scope="col">{{ __('Is assessed by') }}</th>
                        <th scope="col">{{ __('Assesses') }}</th>
                    </x-slot:head>
                    @foreach ($students as $student)
                        @php($sent = $work->get($student->id))
                        <tr wire:key="student-{{ $student->id }}">
                            <th scope="row">
                                {{ $student->name }}
                                <span class="block text-sm font-normal wrap-anywhere text-muted">{{ $sent->title ?? __('No submission') }}</span>
                            </th>
                            <td>
                                <ul class="space-y-1">
                                    @foreach ($sent->assessments ?? [] as $one)
                                        <li wire:key="allocation-{{ $one->id }}" class="flex items-center gap-1">
                                            <span class="min-w-0">{{ $one->user->name }}</span>
                                            @if ($one->assessed_at)
                                                <x-badge tone="success">{{ __('Done') }}</x-badge>
                                            @endif
                                            <flux:button size="xs" variant="ghost" icon="x-mark" wire:click="deallocate({{ $one->id }})"
                                                wire:confirm="{{ $one->assessed_at ? __('This assessment is already done. Remove it with everything :name wrote? This cannot be undone.', ['name' => $one->user->name]) : __('Remove :name as assessor?', ['name' => $one->user->name]) }}"
                                                :aria-label="__('Remove :name as assessor of :author', ['name' => $one->user->name, 'author' => $student->name])" />
                                        </li>
                                    @endforeach
                                </ul>
                            </td>
                            <td>
                                <ul class="space-y-1">
                                    @foreach ($given->get($student->id, []) as $one)
                                        <li>{{ $one->submission->user->name }}</li>
                                    @endforeach
                                </ul>
                            </td>
                        </tr>
                    @endforeach
                </x-table>
                <flux:pagination :paginator="$students" />
            @endif
        @endif
    </div>
</div>
