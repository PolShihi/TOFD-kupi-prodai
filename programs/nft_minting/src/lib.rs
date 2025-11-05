use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{mint_to, Mint, MintTo, Token, TokenAccount},
};

declare_id!("GDq8mbdfEdyhUk8bfi2ZDRUNNfxi8HHNk5UVq3BrTXb");

#[program]
pub mod nft_minting {
    use super::*;

    pub fn initialize_collection(
        ctx: Context<InitializeCollection>,
        _name: String,
        _symbol: String,
        _uri: String,
    ) -> Result<()> {
        let collection_state = &mut ctx.accounts.collection_state;
        collection_state.authority = ctx.accounts.authority.key();
        collection_state.collection_mint = ctx.accounts.collection_mint.key();

        mint_to(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.collection_mint.to_account_info(),
                    to: ctx.accounts.collection_token_account.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            1,
        )?;

        Ok(())
    }

    pub fn mint_nft(
        ctx: Context<MintNft>,
        _name: String,
        _symbol: String,
        _uri: String,
        _seller_fee_basis_points: u16,
    ) -> Result<()> {
        mint_to(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.nft_mint.to_account_info(),
                    to: ctx.accounts.nft_token_account.to_account_info(),
                    authority: ctx.accounts.creator.to_account_info(),
                },
            ),
            1,
        )?;

        Ok(())
    }
}

#[account]
pub struct CollectionState {
    pub authority: Pubkey,
    pub collection_mint: Pubkey,
}

impl CollectionState {
    pub const LEN: usize = 8 + 32 + 32;
}

#[derive(Accounts)]
pub struct InitializeCollection<'info> {
    #[account(
        init,
        payer = authority,
        space = CollectionState::LEN,
        seeds = [b"collection"],
        bump
    )]
    pub collection_state: Account<'info, CollectionState>,

    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        mint::decimals = 0,
        mint::authority = authority.key(),
        mint::freeze_authority = authority.key(),
    )]
    pub collection_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = authority,
        associated_token::mint = collection_mint,
        associated_token::authority = authority,
    )]
    pub collection_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MintNft<'info> {
    #[account(
        seeds = [b"collection"],
        bump,
    )]
    pub collection_state: Account<'info, CollectionState>,

    #[account(mut)]
    pub payer: Signer<'info>,

    pub creator: Signer<'info>,

    #[account(
        init,
        payer = payer,
        mint::decimals = 0,
        mint::authority = creator.key(),
        mint::freeze_authority = creator.key(),
    )]
    pub nft_mint: Account<'info, Mint>,

    #[account(
        init,
        payer = payer,
        associated_token::mint = nft_mint,
        associated_token::authority = creator,
    )]
    pub nft_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum NftMintingError {
    #[msg("Invalid metadata")]
    InvalidMetadata,
}
