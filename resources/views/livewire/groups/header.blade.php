{{-- Title, course tabs and the Groups | Groupings | Overview row. Needs $course and $title. --}}
<x-page-header :title="$title" :breadcrumbs="[
    ['label' => __('My courses'), 'url' => route('my.courses')],
    ['label' => $course->code, 'url' => route('courses.show', $course)],
    ['label' => __('Groups'), 'url' => $title === __('Groups') ? null : route('courses.groups', $course)],
    ...($title === __('Groups') ? [] : [['label' => $title, 'url' => null]]),
]" />

<x-course-nav :course="$course" />

<x-tabs :label="__('Groups')" :items="[
    ['label' => __('Groups'), 'url' => route('courses.groups', $course), 'current' => request()->routeIs('courses.groups', 'courses.groups.members', 'courses.groups.auto')],
    ['label' => __('Groupings'), 'url' => route('courses.groupings', $course), 'current' => request()->routeIs('courses.groupings')],
    ['label' => __('Overview'), 'url' => route('courses.groups.overview', $course), 'current' => request()->routeIs('courses.groups.overview')],
]" />
