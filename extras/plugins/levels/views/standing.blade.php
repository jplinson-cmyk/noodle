{{-- The way to the next level, in words and as a bar. Expects $standing. --}}
@if ($standing['left'] === null)
    <p>{{ __('You have reached the highest level.') }}</p>
@else
    <x-progress :value="$standing['percent']" :label="trans_choice('{1}1 more point to level :level|[2,*]:count more points to level :level', $standing['left'], ['level' => $standing['level'] + 1])" />
@endif
