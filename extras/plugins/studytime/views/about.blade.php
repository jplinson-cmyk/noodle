<x-block :title="__('How this is counted')">
    <div class="space-y-2">
        <p>{{ __('This is an estimate. It is made from the times at which somebody opened a page or did something on this site.') }}</p>
        <p>{{ __('The time until the next page goes to the course of the first page. After more than :minutes minutes without a new page the visit is over, and its last page counts as one minute.', ['minutes' => intdiv(Addons\Studytime\Estimate::PAUSE, 60)]) }}</p>
        <p>{{ __('Reading on paper or in a downloaded file is not in it.') }}</p>
        <p>{{ __('Only courses in which somebody is a student count. A day begins and ends at midnight in the time zone :zone.', ['zone' => App\Settings\Settings::get('timezone')]) }}</p>
    </div>
</x-block>
