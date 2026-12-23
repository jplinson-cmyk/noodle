<?php

use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Events\Logout;
use Illuminate\Support\Facades\Cookie;
use Illuminate\Support\Facades\Event;

// Outlives the session. Still there at the log in page means that nobody logged out: the session ended by itself.
Event::listen(Login::class, fn () => Cookie::queue(Cookie::forever('noodle_signed_in', '1')));
Event::listen(Logout::class, fn () => Cookie::expire('noodle_signed_in'));

return [];
