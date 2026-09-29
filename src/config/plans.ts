import { Shield, Zap, Crown } from 'lucide-react';
import React from 'react';

export interface PlanFeature {
  text: string;
}

export interface Plan {
  id: string;
  name: string;
  price: string;
  priceId: string | null;
  description: string;
  features: string[];
  cta: string;
  href: string;
  highlighted: boolean;
  iconName: 'Shield' | 'Zap' | 'Crown';
}

export const PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Starter',
    price: '0',
    priceId: null,
    description: 'Build your resume and test 1-tap automated applications',
    features: [
      '1 Master Resume & all templates',
      '3 Free AI 1-Tap Auto-Applies (Trial)',
      'Unlimited verified job searches',
      '1 AI Interview Prep session (Trial)',
      'AI Profile Match scoring on all roles',
      'Basic Email Support'
    ],
    cta: 'Get Started Free',
    href: '/signup',
    highlighted: false,
    iconName: 'Shield'
  },
  {
    id: 'pro',
    name: 'Job Hunter Pro',
    price: '19',
    priceId: 'pdt_0Newfu26VwAPCKJBoT8z5',
    description: 'Most popular for active job seekers landing offers fast',
    features: [
      'Up to 5 Tailored Resumes & CVs',
      '15 AI 1-Tap Auto-Applies / day (~450/mo)',
      'Full Interview Prep: Role-Specific Q&A',
      'Question Risk Radar & Application Memory',
      'ATS Keyword Matcher & Bullet Optimizer',
      'Unlimited verified job searches',
      'Priority Support'
    ],
    cta: 'Start Pro - $19/mo',
    href: '/signup?plan=pro',
    highlighted: true,
    iconName: 'Zap'
  },
  {
    id: 'unlimited',
    name: 'Career Accelerator',
    price: '49',
    priceId: 'pdt_0NewgKeXYMkBEofXpxy9Z',
    description: 'Maximum automation, high-volume applies, and voice coaching',
    features: [
      'Unlimited Resumes & Role Tailoring',
      '50 AI 1-Tap Auto-Applies / day (~1,500/mo fair-use)',
      'AI Voice Interview Simulator & Speech Feedback',
      '5-Minute Pre-Interview Refresh & Nervous Mode',
      'Career Story Bank & STAR Tracking',
      'Unlimited verified job searches',
      '24/7 Priority Support'
    ],
    cta: 'Go Accelerator - $49/mo',
    href: '/signup?plan=unlimited',
    highlighted: false,
    iconName: 'Crown'
  }
];
