--
-- PostgreSQL database dump
--

SET statement_timeout = 0;
SET client_encoding = 'UTF8';
SET search_path = public, pg_catalog;

CREATE EXTENSION IF NOT EXISTS plpgsql WITH SCHEMA pg_catalog;

CREATE TABLE public.film (
    film_id integer DEFAULT nextval('public.film_film_id_seq'::regclass) NOT NULL,
    title character varying(255) NOT NULL,
    tags text[],
    length smallint,
    rental_rate numeric(4,2) DEFAULT 4.99 NOT NULL,
    last_update timestamp without time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.film OWNER TO postgres;

CREATE FUNCTION public.film_count() RETURNS integer
    LANGUAGE plpgsql
    AS $$ BEGIN RETURN (SELECT count(*) FROM film); END; $$;

COPY public.film (film_id, title, tags, length, rental_rate, last_update) FROM stdin;
1	ACADEMY DINOSAUR	{trailers,"behind the scenes"}	86	0.99	2006-02-15 05:03:42
2	ACE\tGOLDFINGER	\N	48	4.99	2006-02-15 05:03:42
10	ANGELS LIFE	{}	\N	2.99	2006-02-15 05:03:42
\.

SELECT pg_catalog.setval('public.film_film_id_seq', 10, true);

ALTER TABLE ONLY public.film
    ADD CONSTRAINT film_pkey PRIMARY KEY (film_id);

CREATE INDEX idx_title ON public.film USING btree (title);
