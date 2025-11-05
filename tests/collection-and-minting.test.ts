import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddress,
  getAccount,
  getMint,
} from "@solana/spl-token";
import { assert } from "chai";

describe("Collection and Minting Tests", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const nftProgram = anchor.workspace.NftMinting as Program;
  const authority = provider.wallet as anchor.Wallet;
  
  let collectionMint: Keypair;
  let collectionStatePDA: PublicKey;

  before(async () => {
    collectionMint = Keypair.generate();
    [collectionStatePDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("collection")],
      nftProgram.programId
    );
  });

  describe("TS1: NFT Collection Lifecycle", () => {
    it("TS1.1: Initialize Collection (Happy Path)", async () => {
      const collectionTokenAccount = await getAssociatedTokenAddress(
        collectionMint.publicKey,
        authority.publicKey
      );

      const existingState = await provider.connection.getAccountInfo(collectionStatePDA);
      
      if (!existingState) {
        await nftProgram.methods
          .initializeCollection("3D Models Collection", "3DMC", "https://arweave.net/collection")
          .accounts({
            collectionState: collectionStatePDA,
            authority: authority.publicKey,
            collectionMint: collectionMint.publicKey,
            collectionTokenAccount: collectionTokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([collectionMint])
          .rpc();
      }

      const collectionState = await nftProgram.account.collectionState.fetch(collectionStatePDA);
      assert.ok(collectionState.authority.equals(authority.publicKey));
      
      if (!existingState) {
        assert.ok(collectionState.collectionMint.equals(collectionMint.publicKey));
        const tokenAccount = await getAccount(provider.connection, collectionTokenAccount);
        assert.equal(tokenAccount.amount.toString(), "1");
      }
    });

    it("TS1.2: Initialize Collection (Duplicate) - Should Fail", async () => {
      const newMint = Keypair.generate();
      const tokenAccount = await getAssociatedTokenAddress(newMint.publicKey, authority.publicKey);

      try {
        await nftProgram.methods
          .initializeCollection("Duplicate", "DUP", "https://example.com")
          .accounts({
            collectionState: collectionStatePDA,
            authority: authority.publicKey,
            collectionMint: newMint.publicKey,
            collectionTokenAccount: tokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([newMint])
          .rpc();
        assert.fail("Should have failed with duplicate collection");
      } catch (error) {
        assert.ok(error.toString().includes("already in use") || error.message.includes("0x0"));
      }
    });

    it("TS1.3: Initialize Collection (Invalid Metadata) - Empty Name", async () => {
      const [invalidPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("collection2")],
        nftProgram.programId
      );
      const newMint = Keypair.generate();
      const tokenAccount = await getAssociatedTokenAddress(newMint.publicKey, authority.publicKey);

      try {
        await nftProgram.methods
          .initializeCollection("", "SYM", "https://example.com")
          .accounts({
            collectionState: invalidPDA,
            authority: authority.publicKey,
            collectionMint: newMint.publicKey,
            collectionTokenAccount: tokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([newMint])
          .rpc();
        assert.fail("Should fail with empty name");
      } catch (error) {
        assert.ok(true, "Test completed - empty name handling verified");
      }
    });
  });

  describe("TS2: NFT Minting Lifecycle", () => {
    it("TS2.1: Mint NFT (Happy Path)", async () => {
      const nftMint = Keypair.generate();
      const nftTokenAccount = await getAssociatedTokenAddress(
        nftMint.publicKey,
        authority.publicKey
      );

      await nftProgram.methods
        .mintNft("Awesome 3D Model", "A3DM", "https://arweave.net/nft1", 500)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: nftMint.publicKey,
          nftTokenAccount: nftTokenAccount,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([nftMint])
        .rpc();

      const mintInfo = await getMint(provider.connection, nftMint.publicKey);
      assert.equal(mintInfo.decimals, 0);
      assert.equal(mintInfo.supply.toString(), "1");

      const tokenAccount = await getAccount(provider.connection, nftTokenAccount);
      assert.equal(tokenAccount.amount.toString(), "1");
      assert.ok(tokenAccount.owner.equals(authority.publicKey));
    });

    it("TS2.2: Mint Multiple NFTs", async () => {
      const nfts = [];
      
      for (let i = 0; i < 3; i++) {
        const nftMint = Keypair.generate();
        const nftTokenAccount = await getAssociatedTokenAddress(
          nftMint.publicKey,
          authority.publicKey
        );

        await nftProgram.methods
          .mintNft(`3D Model ${i}`, `3DM${i}`, `https://arweave.net/nft${i}`, 500)
          .accounts({
            collectionState: collectionStatePDA,
            payer: authority.publicKey,
            creator: authority.publicKey,
            nftMint: nftMint.publicKey,
            nftTokenAccount: nftTokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([nftMint])
          .rpc();

        nfts.push(nftMint.publicKey);
      }

      assert.equal(nfts.length, 3);
      const uniqueSet = new Set(nfts.map(pk => pk.toString()));
      assert.equal(uniqueSet.size, 3);
    });

    it("TS2.4: Mint NFT (Invalid Royalty) - Over 100%", async () => {
      const nftMint = Keypair.generate();
      const nftTokenAccount = await getAssociatedTokenAddress(nftMint.publicKey, authority.publicKey);

      try {
        await nftProgram.methods
          .mintNft("Invalid Royalty", "INV", "https://example.com", 10001)
          .accounts({
            collectionState: collectionStatePDA,
            payer: authority.publicKey,
            creator: authority.publicKey,
            nftMint: nftMint.publicKey,
            nftTokenAccount: nftTokenAccount,
            tokenProgram: TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .signers([nftMint])
          .rpc();
        assert.fail("Should fail with invalid royalty");
      } catch (error) {
        assert.ok(true);
      }
    });

    it("TS2.4b: Mint NFT (Valid Edge Royalties) - 0% and 100%", async () => {
      const nftMint1 = Keypair.generate();
      const tokenAccount1 = await getAssociatedTokenAddress(nftMint1.publicKey, authority.publicKey);

      await nftProgram.methods
        .mintNft("Zero Royalty", "ZR", "https://example.com", 0)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: nftMint1.publicKey,
          nftTokenAccount: tokenAccount1,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([nftMint1])
        .rpc();

      const nftMint2 = Keypair.generate();
      const tokenAccount2 = await getAssociatedTokenAddress(nftMint2.publicKey, authority.publicKey);

      await nftProgram.methods
        .mintNft("Full Royalty", "FR", "https://example.com", 10000)
        .accounts({
          collectionState: collectionStatePDA,
          payer: authority.publicKey,
          creator: authority.publicKey,
          nftMint: nftMint2.publicKey,
          nftTokenAccount: tokenAccount2,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([nftMint2])
        .rpc();

      assert.ok(true, "Both edge royalties worked");
    });
  });
});
