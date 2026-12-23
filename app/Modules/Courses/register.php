<?php

return [
    'course_nav' => [
        ['label' => 'Participants', 'route' => 'courses.participants', 'icon' => 'users', 'order' => 25, 'can' => 'seeParticipants'],
        ['label' => 'Settings', 'route' => 'courses.edit', 'icon' => 'cog-6-tooth', 'order' => 20, 'can' => 'update'],
    ],
];
