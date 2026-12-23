<?php

namespace App\Availability;

/** What "Restrict access" says about one activity or section for one person. */
final readonly class Result
{
    /**
     * @param  bool  $open  the person may go in
     * @param  bool  $shown  the person may know it exists; always true when open
     * @param  list<string>  $reasons  for students, what is still missing. For staff, who always get in, every restriction that is set
     */
    public function __construct(
        public bool $open = true,
        public bool $shown = true,
        public array $reasons = [],
    ) {}
}
