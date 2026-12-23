<div>
    @include('livewire.activities.header', ['heading' => __('Grade people')])
    <p class="mb-4 text-muted">{{ __('One mark for everything a student posted in this forum.') }}</p>

    @include('livewire.groups.picker')

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @else
        <ul class="space-y-4">
            @foreach ($students as $student)
                @php $written = $posts->get($student->id, collect()); @endphp
                <li wire:key="student-{{ $student->id }}" class="grid gap-6 rounded-md border border-line bg-surface p-4 lg:grid-cols-[1fr_20rem]">
                    <div class="min-w-0">
                        <h2 class="flex items-center gap-3 text-xl/6 font-bold text-ink"><x-avatar :user="$student" /><span class="min-w-0 wrap-anywhere">{{ $student->name }}</span></h2>
                        <p class="mt-1 text-muted">{{ trans_choice('{0} No messages|{1} :count message|[2,*] :count messages', $written->count()) }}</p>
                        @if ($written->isNotEmpty())
                            <details class="mt-3">
                                <summary class="cursor-pointer rounded-sm text-accent-content">{{ __('Read messages') }}</summary>
                                <ul class="mt-3 space-y-3">
                                    @foreach ($written as $post)
                                        <li wire:key="post-{{ $post->id }}" class="border-s-4 border-line ps-4">
                                            <p class="text-sm">
                                                <a href="{{ route('forums.discussion', ['discussion' => $post->discussion, 'post' => $post->id]) }}#post-{{ $post->id }}" class="rounded-sm text-accent-content hover:underline">{{ $post->heading() }}</a>
                                                <x-datetime :value="$post->created_at" class="text-muted" />
                                            </p>
                                            <x-markdown :text="$post->body" />
                                        </li>
                                    @endforeach
                                </ul>
                            </details>
                        @endif
                    </div>
                    <form wire:submit="save({{ $student->id }})" class="space-y-4">
                        @if ($item->type === 'scale')
                            <flux:select wire:model="marks.{{ $student->id }}.points" :label="__('Mark')">
                                <flux:select.option value="">{{ __('No mark') }}</flux:select.option>
                                @foreach ($item->scale->words as $word)
                                    <flux:select.option :value="$loop->iteration">{{ $word }}</flux:select.option>
                                @endforeach
                            </flux:select>
                        @else
                            <flux:input wire:model="marks.{{ $student->id }}.points" type="number" step="any" min="0" :max="(float) $item->max_points" :label="__('Mark out of :max', ['max' => (float) $item->max_points])" />
                        @endif
                        <flux:textarea wire:model="marks.{{ $student->id }}.feedback" rows="3" maxlength="5000" :label="__('Feedback')" />
                        <flux:button type="submit" size="sm" :aria-label="__('Save the mark of :name', ['name' => $student->name])">{{ __('Save') }}</flux:button>
                    </form>
                </li>
            @endforeach
        </ul>
        @if ($students->hasPages())
            <flux:pagination :paginator="$students" class="mt-4" />
        @endif
    @endif
</div>
