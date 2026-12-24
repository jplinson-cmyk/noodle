<x-layouts::auth :title="__('Check a certificate')">
    <div class="flex flex-col gap-6">
        @if ($issued === null)
            <x-auth-header :title="__('We do not know this code')" :description="__('No certificate of this site has it. Look at the code on the paper again: it has 16 letters and digits.')" />
        @else
            <x-auth-header :title="$issued->withdrawn_at ? __('This certificate is not valid any more') : __('This certificate is real')"
                :description="$issued->withdrawn_at ? __('It was given by this site and withdrawn later.') : __('It was given by this site and it is valid.')" />

            <dl class="flex flex-col gap-4">
                <div>
                    <dt class="text-sm text-muted">{{ __('Name') }}</dt>
                    <dd class="font-semibold wrap-anywhere">{{ $issued->student_name ?? __('The personal details were removed.') }}</dd>
                </div>
                <div>
                    <dt class="text-sm text-muted">{{ __('Course') }}</dt>
                    <dd class="font-semibold wrap-anywhere">{{ $issued->course_title }}</dd>
                </div>
                <div>
                    <dt class="text-sm text-muted">{{ __('Date') }}</dt>
                    <dd class="font-semibold">{{ $issued->day() }}</dd>
                </div>
            </dl>
        @endif
    </div>
</x-layouts::auth>
