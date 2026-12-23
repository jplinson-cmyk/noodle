<?php

use App\Providers\AppServiceProvider;
use App\Providers\FortifyServiceProvider;
use App\Providers\ModuleServiceProvider;
use App\Providers\MorphMapServiceProvider;

return [
    AppServiceProvider::class,
    FortifyServiceProvider::class,
    MorphMapServiceProvider::class,
    ModuleServiceProvider::class,
];
