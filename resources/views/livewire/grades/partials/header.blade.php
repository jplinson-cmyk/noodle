{{-- The top of every gradebook page: the course name and the course tabs. $heading is the name of this page. --}}
<x-page-header
    :title="$course->title"
    :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Grades'), 'url' => route(auth()->user()->can('viewGradebook', $course) ? 'grades.course' : 'grades.mine', $course)],
        ['label' => $heading, 'url' => null],
    ]"
/>
<x-course-nav :course="$course" />
