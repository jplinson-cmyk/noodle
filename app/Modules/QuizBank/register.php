<?php

return [
    'course_nav' => [
        ['label' => 'Question bank', 'route' => 'courses.questions', 'icon' => 'question-mark-circle', 'order' => 70, 'can' => 'update', 'more' => true, 'active' => ['courses.questions.*']],
    ],
];
