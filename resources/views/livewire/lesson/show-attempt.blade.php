<div>
    @include('livewire.activities.header', ['heading' => $staff ? __('Attempt by :name', ['name' => $attempt->user->name]) : __('Your answers')])

    <dl class="mb-6 flex flex-wrap gap-x-10 gap-y-3">
        <div><dt class="text-sm text-muted">{{ __('Started') }}</dt><dd><x-datetime :value="$attempt->started_at" /></dd></div>
        <div><dt class="text-sm text-muted">{{ __('Finished') }}</dt><dd>@if ($attempt->finished_at)<x-datetime :value="$attempt->finished_at" />@else{{ __('Not finished') }}@endif</dd></div>
        <div><dt class="text-sm text-muted">{{ __('Score') }}</dt><dd>{{ ! $showsScore ? __('Not released yet') : ($attempt->percent === null ? '-' : App\Grades\GradeBook::percent((float) $attempt->percent)) }}</dd></div>
    </dl>

    @if ($tries->isEmpty())
        <x-empty-state icon="map" :title="__('No questions were answered')" />
    @endif

    <ol class="space-y-4">
        @foreach ($tries as $rows)
            <li wire:key="page-{{ $rows[0]->lesson_page_id }}">
                <x-card class="space-y-4">
                    <h3 class="text-xl/6 font-bold wrap-anywhere">{{ $rows[0]->page->title }}</h3>
                    <x-markdown :text="$rows[0]->page->body" />
                    @foreach ($rows as $row)
                        <div class="border-t border-line pt-3">
                            <p class="text-sm text-muted">
                                {{ __('Answer :n', ['n' => $loop->iteration]) }}
                                @if ($showsScore && $row->points !== null)
                                    <span>, {{ $row->page->type === 'essay' ? '' : ($row->is_correct ? __('right') : __('not right')).', ' }}{{ __(':points of :max points', ['points' => (float) $row->points, 'max' => (float) $row->max_points]) }}</span>
                                @elseif ($row->points === null)
                                    <span>, {{ __('waiting for a teacher') }}</span>
                                @endif
                            </p>
                            @foreach ($row->response['texts'] ?? [] as $text)
                                <p class="whitespace-pre-line wrap-anywhere">{{ $text }}</p>
                            @endforeach
                            @if ($showsScore && $row->feedback)
                                <div class="mt-3 rounded-md bg-sunk p-3">
                                    <p class="text-sm font-medium">{{ __('Comment from your teacher') }}</p>
                                    <x-markdown :text="$row->feedback" />
                                </div>
                            @endif
                        </div>
                    @endforeach
                </x-card>
            </li>
        @endforeach
    </ol>
</div>
