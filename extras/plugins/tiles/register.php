<?php

use Addons\Tiles\Models\CourseTiles;
use Addons\Tiles\Models\Tile;
use App\Models\Course;

return [
    'course_nav' => [
        ['label' => 'Tiles', 'route' => 'tiles.settings', 'icon' => 'squares-2x2', 'order' => 105, 'can' => 'update', 'more' => true],
    ],
    'section_list' => [
        ['view' => 'tiles::sections', 'when' => fn (Course $course): bool => CourseTiles::areOn($course)],
    ],
    'content_tables' => [
        'tiles_courses' => ['courses', 'course_id', CourseTiles::class],
        'tiles_sections' => ['sections', 'section_id', Tile::class],
    ],
];
