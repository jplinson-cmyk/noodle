<?php

return [

    // ADDONS=false in .env starts the site without any plugin or theme.
    'on' => env('ADDONS', true),

    // Where installed plugins and themes are. An update of Noodle leaves this folder alone.
    'folder' => base_path('addons'),

    // The sums of the plugins that were published with Noodle. No other plugin is accepted.
    'official' => app_path('Addons/official.json'),

    // Where people find the downloads.
    'downloads' => 'https://github.com/jplinson-cmyk/noodle/releases',

];
