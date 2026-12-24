@php $until = Addons\Studytime\StudyTime::until(); @endphp
{{ __('This is an estimate.') }}
{{ $until->isYesterday() ? __('It goes up to yesterday, :day.', ['day' => $until->translatedFormat('j F')]) : __('It goes up to :day.', ['day' => $until->translatedFormat('j F')]) }}
